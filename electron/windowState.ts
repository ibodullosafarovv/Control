import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { BrowserWindow, Rectangle, Screen } from 'electron';
import { atomicText, readText } from './safeFiles';
import { bool, integer, shape } from './validation';

export const MAIN_WINDOW_MIN_SIZE = { minWidth: 820, minHeight: 620 };
const DEFAULT_SIZE = { width: 1200, height: 800 };
const coordinate = integer(-(2 ** 31), 2 ** 31 - 1);
const dimension = integer(1, 2 ** 31 - 1);
const boundsShape = shape<Rectangle>({ x: coordinate, y: coordinate, width: dimension, height: dimension });
const stateShape = shape({ bounds: boundsShape, maximized: bool });

type Displays = Pick<Screen, 'getAllDisplays' | 'getPrimaryDisplay'>;

function overlap(a: Rectangle, b: Rectangle): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, width) * Math.max(0, height);
}

function fitBounds(bounds: Rectangle | undefined, displays: Displays): Rectangle {
  let area = displays.getPrimaryDisplay().workArea;
  let largestOverlap = 0;
  if (bounds) {
    for (const display of displays.getAllDisplays()) {
      const intersection = overlap(bounds, display.workArea);
      if (intersection > largestOverlap) {
        area = display.workArea;
        largestOverlap = intersection;
      }
    }
  }

  const { minWidth, minHeight } = MAIN_WINDOW_MIN_SIZE;
  const size = bounds ?? DEFAULT_SIZE;
  // Leave room around a normal window if its old size would fill the new display.
  // On macOS, filling the work area is itself treated as zoomed.
  const fillsArea = size.width >= area.width && size.height >= area.height;
  const margin = fillsArea ? 48 : 0;
  const width = Math.max(minWidth, Math.min(size.width, area.width - margin));
  const height = Math.max(minHeight, Math.min(size.height, area.height - margin));
  const maxX = area.x + Math.max(0, area.width - width);
  const maxY = area.y + Math.max(0, area.height - height);
  return {
    x: bounds && largestOverlap > 0 ? Math.min(maxX, Math.max(area.x, bounds.x)) : Math.floor((area.x + maxX) / 2),
    y: bounds && largestOverlap > 0 ? Math.min(maxY, Math.max(area.y, bounds.y)) : Math.floor((area.y + maxY) / 2),
    width,
    height,
  };
}

export function readWindowState(file: string, displays: Displays) {
  let saved;
  try {
    const value: unknown = JSON.parse(readText(file, 4096));
    if (stateShape(value)) saved = value;
  } catch {
    // A missing or unreadable file uses the first-launch defaults.
  }
  return { bounds: fitBounds(saved?.bounds, displays), maximized: saved?.maximized ?? true };
}

export function manageWindowState(
  window: BrowserWindow,
  file: string,
  maximized: boolean,
  displays: Screen,
  animateOpening = false,
) {
  let ready = false;
  let lastSaved: string | undefined;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let animationTimer: ReturnType<typeof setTimeout> | undefined;

  const show = (restore = false) => {
    if (!ready || window.isDestroyed()) return;
    if (restore && window.isMinimized()) window.restore();
    if (!window.isVisible()) window.show();
    window.focus();
  };

  const save = () => {
    clearTimeout(saveTimer);
    if (!ready || window.isDestroyed()) return;
    // macOS reports false for isMaximized() while minimized or fullscreen.
    // Keep the last zoom state through those modes and fullscreen transitions.
    if (!window.isMinimized() && !window.isFullScreen() && window.isResizable()) {
      maximized = window.isMaximized();
    }
    const bounds = window.getNormalBounds();
    if (!boundsShape(bounds)) return;
    const content = JSON.stringify({ bounds, maximized });
    if (content === lastSaved) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      atomicText(file, content);
      lastSaved = content;
    } catch (error) {
      console.warn('Unable to save window state:', error);
    }
  };

  const scheduleSave = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 200);
  };

  const recoverOffscreenWindow = () => {
    if (window.isDestroyed() || window.isMinimized() || window.isMaximized() ||
        window.isFullScreen() || !window.isResizable()) return;
    const bounds = window.getBounds();
    if (displays.getAllDisplays().some(display => overlap(bounds, display.workArea) > 0)) return;
    window.setBounds(fitBounds(bounds, displays));
    if (ready) scheduleSave();
  };

  window.once('ready-to-show', () => {
    recoverOffscreenWindow();
    if (animateOpening) window.setOpacity(0);
    // maximize() zooms the hidden window before making it visible.
    if (maximized) {
      window.maximize();
      window.focus();
    } else {
      window.show();
    }
    ready = true;
    if (animateOpening) {
      const started = Date.now();
      const fadeIn = () => {
        if (window.isDestroyed()) return;
        const progress = Math.min((Date.now() - started) / 240, 1);
        window.setOpacity(1 - (1 - progress) ** 3);
        if (progress < 1) animationTimer = setTimeout(fadeIn, 16);
      };
      fadeIn();
    }
    save();
  });

  window.on('move', scheduleSave);
  window.on('resize', scheduleSave);
  window.on('restore', scheduleSave);
  window.on('leave-full-screen', scheduleSave);
  window.on('maximize', save);
  window.on('unmaximize', scheduleSave);
  window.on('close', save);
  displays.on('display-removed', recoverOffscreenWindow);
  displays.on('display-metrics-changed', recoverOffscreenWindow);
  window.once('closed', () => {
    clearTimeout(saveTimer);
    clearTimeout(animationTimer);
    displays.removeListener('display-removed', recoverOffscreenWindow);
    displays.removeListener('display-metrics-changed', recoverOffscreenWindow);
  });
  return { show, save };
}
