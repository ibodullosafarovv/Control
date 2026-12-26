import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserWindow, Rectangle, Screen } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { manageWindowState, readWindowState } from '../services/electron/windowState';

const primary = { workArea: { x: 0, y: 30, width: 1440, height: 850 } };
const external = { workArea: { x: -1600, y: -90, width: 1600, height: 950 } };
const normalBounds = { x: -1500, y: 15, width: 1000, height: 700 };

class TestScreen extends EventEmitter {
  displays = [primary];
  getAllDisplays = () => this.displays;
  getPrimaryDisplay = () => primary;
  asScreen = () => this as unknown as Screen;
}

class TestWindow extends EventEmitter {
  private visible = false;
  maximized = false;
  minimized = false;
  fullscreen = false;

  constructor(private bounds: Rectangle) { super(); }
  show = vi.fn(() => { this.visible = true; });
  focus = vi.fn();
  setOpacity = vi.fn();
  maximize = vi.fn(() => {
    this.maximized = true;
    this.visible = true;
    this.emit('maximize');
  });
  restore = vi.fn();
  isDestroyed = () => false;
  isVisible = () => this.visible;
  isMaximized = () => this.maximized && !this.minimized && !this.fullscreen;
  isMinimized = () => this.minimized;
  isFullScreen = () => this.fullscreen;
  isResizable = () => true;
  getNormalBounds = () => this.bounds;
  getBounds = () => this.maximized ? primary.workArea : this.bounds;
  setBounds = (bounds: Rectangle) => {
    this.bounds = bounds;
    this.emit('move');
    this.emit('resize');
  };
  asWindow = () => this as unknown as BrowserWindow;
}

describe('main window state', () => {
  let dir: string;
  let file: string;
  let screen: TestScreen;

  beforeEach(() => {
    vi.useFakeTimers();
    dir = mkdtempSync(join(tmpdir(), 'control-window-state-'));
    file = join(dir, 'window-state.json');
    screen = new TestScreen();
  });

  afterEach(() => {
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  });

  function launch() {
    const state = readWindowState(file, screen.asScreen());
    const window = new TestWindow(state.bounds);
    const controller = manageWindowState(window.asWindow(), file, state.maximized, screen.asScreen());
    return { window, controller };
  }

  it('first reveals a fresh window through native maximize after the renderer is ready', () => {
    const { window, controller } = launch();
    controller.show();
    expect(window.isVisible()).toBe(false);
    expect(window.maximize).not.toHaveBeenCalled();
    expect(window.focus).not.toHaveBeenCalled();

    window.emit('ready-to-show');
    expect(window.maximize).toHaveBeenCalledOnce();
    expect(window.show).not.toHaveBeenCalled();
    expect(window.focus).toHaveBeenCalledOnce();
    expect(window.isFullScreen()).toBe(false);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      bounds: { x: 120, y: 55, width: 1200, height: 800 },
      maximized: true,
    });
  });

  it('restores a minimized window on a tray click or a second launch', () => {
    const { window, controller } = launch();
    window.emit('ready-to-show');
    window.minimized = true;
    controller.show();
    expect(window.restore).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledTimes(2);
  });

  it('fades the ready window in and finishes fully opaque', () => {
    const window = new TestWindow(normalBounds);
    manageWindowState(window.asWindow(), file, false, screen.asScreen(), true);
    window.emit('ready-to-show');
    expect(window.setOpacity).toHaveBeenCalledWith(0);
    vi.advanceTimersByTime(256);
    expect(window.setOpacity).toHaveBeenLastCalledWith(1);
  });

  it('restores normal bounds and remembers the maximized state separately', () => {
    screen.displays.push(external);
    writeFileSync(file, JSON.stringify({ bounds: normalBounds, maximized: false }));
    const { window, controller } = launch();
    window.emit('ready-to-show');
    expect(window.show).toHaveBeenCalledOnce();
    expect(window.maximize).not.toHaveBeenCalled();
    expect(window.getBounds()).toEqual(normalBounds);

    const moved = { ...normalBounds, x: -1550, height: 740 };
    window.setBounds(moved);
    window.maximize();
    window.fullscreen = true;
    controller.save();
    expect(readWindowState(file, screen.asScreen())).toEqual({ bounds: moved, maximized: true });

    const restored = launch().window;
    restored.emit('ready-to-show');
    expect(restored.maximize).toHaveBeenCalledOnce();
    expect(restored.getNormalBounds()).toEqual(moved);

    restored.maximized = false;
    restored.emit('unmaximize');
    restored.setBounds(normalBounds);
    restored.emit('close');
    expect(readWindowState(file, screen.asScreen())).toEqual({ bounds: normalBounds, maximized: false });
  });

  it('recenters a window from a disconnected display and keeps its maximize preference', () => {
    writeFileSync(file, JSON.stringify({ bounds: normalBounds, maximized: true }));
    expect(readWindowState(file, screen.asScreen())).toEqual({
      bounds: { x: 220, y: 105, width: 1000, height: 700 },
      maximized: true,
    });
  });

  it('fits saved bounds to a resized display with room to unmaximize', () => {
    const smaller = { workArea: { x: -1000, y: 30, width: 1000, height: 680 } };
    screen.displays.push(smaller);
    writeFileSync(file, JSON.stringify({
      bounds: { x: -1500, y: -80, width: 1100, height: 900 },
      maximized: false,
    }));
    expect(readWindowState(file, screen.asScreen())).toEqual({
      bounds: { x: -1000, y: 30, width: 952, height: 632 },
      maximized: false,
    });
  });

  it('brings a stranded normal window back after a live display removal', () => {
    screen.displays.push(external);
    writeFileSync(file, JSON.stringify({ bounds: normalBounds, maximized: false }));
    const { window } = launch();
    window.emit('ready-to-show');
    screen.displays.pop();
    screen.emit('display-removed', {}, external);
    expect(window.getBounds()).toEqual({ x: 220, y: 105, width: 1000, height: 700 });
    vi.advanceTimersByTime(200);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ bounds: window.getBounds(), maximized: false });
    window.emit('closed');
    expect(screen.listenerCount('display-removed')).toBe(0);
  });

  it('uses first-launch defaults for invalid saved geometry', () => {
    writeFileSync(file, JSON.stringify({ bounds: { ...normalBounds, width: -100 }, maximized: false }));
    const { window } = launch();
    window.emit('ready-to-show');
    expect(window.maximize).toHaveBeenCalledOnce();
  });
});
