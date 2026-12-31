import { pathToFileURL } from 'url';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { atomicText, readText } from './safeFiles';
import { purposeSessionRequest } from './ipcModels';
import { parseControlLink } from './companion';
import { SpazioBridge } from './spazioBridge';
import { validatedHandle, validatedSyncHandle, bindRenderer } from './validatedIpc';
import { app, BrowserWindow, dialog, Tray, Menu, Notification, nativeImage, nativeTheme, powerMonitor, screen, systemPreferences, shell } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { createSoftwareUpdates, supportsSoftwareUpdates } from './softwareUpdates';
import { localStore } from './store';
import type { SaveReply } from '../../src/desktop/types/storeHealth';
import { calmProgress, fillLogo } from './dockProgress';
import { confirmUnsaved } from './unsavedQuit';
import { blocker, appBlocker } from './blocker';
import { sessionBlocking } from './sessionBlocking';
import { calendarManager } from './calendar';
import { obsidianManager } from './obsidian';
import { plannerMarkdown } from './plannerMarkdown';
import { registerVaultIpc } from './vaultIpc';
import { GoogleSyncService } from './google/service';
import { cancelAccountSignIn, registerAccountIpc } from './account';
import { registerLegalIpc } from './legal';
import { registerLinkIpc } from './links';
import { makeSafeStorageCipher } from './secureStorage';
import { AutoExecService } from './autoexec';
import { activityTracker } from './activity';
import { feedbackService } from './feedback';
import { writeWidgetState } from './widgetBridge';
import {
  openQuickNote,
  registerQuickNoteIpc,
  registerQuickNoteShortcut,
  unregisterQuickNoteShortcut,
} from './quicknote';
import type { CaptureTarget } from './quicknote';
import { COMPANION_REQUEST_FILE, isValidCompanionCommand, parseCompanionUrl } from './companion';
import type { CompanionCommand } from './companion';
import { IS_MAC, IS_WINDOWS, IS_WINDOWS_PORTABLE, dataPath } from './platform';
import { onOpenUrl, onSecondInstance } from './appLifecycle';
import { MAIN_WINDOW_MIN_SIZE, manageWindowState, readWindowState } from './windowState';
import { IpcActionResult, ControlAppData, ScheduleBlock, BlockingStrategy, PurposeSessionRequest, Note, SessionBlockingRequest, ThemeId } from '../../src/desktop/types';

let mainWindow: BrowserWindow | null = null;
let mainWindowState: ReturnType<typeof manageWindowState> | null = null;
// An isolated UI test must never alter the user's system integrations.
const isolatedUiTest = process.env.CONTROL_UI_TEST_MODE === '1' && !!process.env.CONTROL_DATA_DIR;
const spazioBridge = new SpazioBridge(() => mainWindow, () => mainWindowState?.show());
let tray: Tray | null = null;
let isQuitting = false;
let quitCleanupComplete = false;
let checkingUnsaved = false;
let softwareUpdates: ReturnType<typeof createSoftwareUpdates> | undefined;
let stopPurposeRequestWatcher: (() => void) | null = null;
let stopCompanionRequestWatcher: (() => void) | null = null;
let widgetStatePoller: ReturnType<typeof setInterval> | null = null;
/** Publish the current app state for the native macOS widgets (best-effort). */
function publishWidgetState() {
  // The widget keeps its last state while the workspace cannot be opened.
  if (!IS_MAC || isolatedUiTest || localStore.health.outcome === 'failed') return;
  try {
    writeWidgetState(localStore.get());
  } catch (err) {
    console.warn('Widget state publish failed:', err);
  }
}

let googleSync: GoogleSyncService;
const autoExec = new AutoExecService({
  getWindow: () => mainWindow,
  getData: () => localStore.get(),
  showWindow: () => mainWindowState?.show(),
  paused: () => localStore.paused,
});

function focusSessionActive(): boolean {
  return !!(currentTrayInfo?.isActive || localStore.get().activeSession);
}

async function prepareToQuit(): Promise<void> {
  if (!isolatedUiTest) await sessionBlocking.stopAll();
  mainWindowState?.save();
  localStore.flushSync();
}

function requestQuit(confirmed = false): void {
  if (isQuitting) return;
  if (!confirmed && focusSessionActive() && mainWindow && !mainWindow.isDestroyed()) {
    mainWindowState?.show();
    mainWindow.webContents.send('control:triggerLeaveModal');
    return;
  }
  if (checkingUnsaved) return;
  checkingUnsaved = true;
  void confirmUnsaved(localStore, mainWindow, dialog).catch(error => {
    console.warn('Could not ask about unsaved changes:', error);
    return true;
  }).then(leave => { if (leave) finishQuit(); }).finally(() => { checkingUnsaved = false; });
}

function finishQuit(): void {
  isQuitting = true;
  void prepareToQuit().catch(error => console.warn('Quit cleanup failed:', error)).finally(() => {
    softwareUpdates?.installOnQuit();
    quitCleanupComplete = true;
    app.quit();
  });
}

function restartForUpdate(): boolean {
  // An update can wait; changes that are not on disk cannot.
  if (!localStore.flush() || localStore.problem) return false;
  if (isQuitting || !softwareUpdates?.beginInstall(focusSessionActive())) return false;
  const updates = softwareUpdates;
  isQuitting = true;
  void prepareToQuit().then(() => {
    quitCleanupComplete = true;
    updates.installOnQuit();
    updates.restart();
  }).catch(error => updates.installFailed(error));
  return true;
}

const devUrl = (() => {
  if (app.isPackaged || !process.env.VITE_DEV_SERVER_URL) return undefined;
  try {
    const url = new URL(process.env.VITE_DEV_SERVER_URL);
    if (['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
        !url.username && !url.password) return url.href;
  } catch { /* use the bundled document */ }
  return undefined;
})();
const PURPOSE_REQUEST_FILE = dataPath('purpose-session-request.json');

function sendToRenderer(channel: string, payload?: unknown): void {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(channel, payload);
    }
  } catch {
    // Window gone; event is dropped.
  }
}

// Quick-note capture target (popup window). Resolved once the app is ready.
let captureTarget: CaptureTarget | null = null;

function resolveCaptureTarget(): CaptureTarget {
  const root = app.getAppPath();
  // NSIS can start the portable copy under an 8.3 alias such as RUNNER~1.
  // Chromium expands that alias when loading file URLs. Resolve the physical
  // directory outside the ASAR first so our exact IPC document check agrees.
  const appPath = IS_WINDOWS && app.isPackaged
    ? path.join(fs.realpathSync.native(path.dirname(root)), path.basename(root))
    : root;
  const preloadCandidates = [
    path.join(appPath, 'dist-electron/services/electron/preload.js'),
    path.join(__dirname, 'preload.js'),
    path.join(__dirname, '../preload.js'),
  ];
  const preloadPath = preloadCandidates.find((p) => fs.existsSync(p)) || preloadCandidates[0];
  if (devUrl) {
    return { preloadPath, devUrl };
  }
  const indexCandidates = [
    path.join(appPath, 'dist/index.html'),
    path.join(__dirname, '../../../dist/index.html'),
    path.join(__dirname, '../dist/index.html'),
  ];
  const filePath = indexCandidates.find((p) => fs.existsSync(p)) || indexCandidates[0];
  return { preloadPath, filePath };
}

/** What the window opens in, before its page has loaded. */
function startingTheme(): ThemeId {
  const { theme, followSystemTheme } = localStore.get().settings;
  return !followSystemTheme ? theme : nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}

function openCapture(): void {
  if (!captureTarget) return;
  let theme: string | undefined;
  try {
    theme = startingTheme();
  } catch {
    theme = undefined;
  }
  openQuickNote(captureTarget, theme);
}

function getPurposeSessionRequest(): PurposeSessionRequest | null {
  try {
    if (!fs.existsSync(PURPOSE_REQUEST_FILE)) return null;
    const request: unknown = JSON.parse(readText(PURPOSE_REQUEST_FILE, 32_768));
    return purposeSessionRequest(request) ? request : null;
  } catch (error) {
    console.warn('Unable to read Purpose session request:', error);
    return null;
  }
}

function acknowledgePurposeSessionRequest(id: string): boolean {
  const request = getPurposeSessionRequest();
  if (!request || request.id !== id) return false;
  try {
    fs.unlinkSync(PURPOSE_REQUEST_FILE);
    return true;
  } catch (error) {
    console.warn('Unable to acknowledge Purpose session request:', error);
    return false;
  }
}

function notifyPurposeSessionIfPresent() {
  if (getPurposeSessionRequest() && mainWindow && !mainWindow.isDestroyed()) {
    mainWindowState?.show();
    mainWindow.webContents.send('control:purposeSessionRequested');
  }
}

function startPurposeRequestWatcher() {
  if (stopPurposeRequestWatcher) return;
  stopPurposeRequestWatcher = watchRequestFile(PURPOSE_REQUEST_FILE, notifyPurposeSessionIfPresent);
}

/**
 * Watch a small request file without a 700 ms polling timer. `fs.watch` reacts
 * immediately to the atomic rename writes used by URL/Companion hand-off; a
 * slow fallback catches filesystems where directory events are unreliable.
 */
function watchRequestFile(filePath: string, onChange: () => void): () => void {
  const dir = path.dirname(filePath);
  const basename = path.basename(filePath);
  let watcher: fs.FSWatcher | null = null;
  let fallback: ReturnType<typeof setInterval> | null = null;

  try {
    fs.mkdirSync(dir, { recursive: true });
    watcher = fs.watch(dir, (_event, filename) => {
      if (!filename || filename.toString() === basename) onChange();
    });
    watcher.on('error', () => {
      watcher?.close();
      watcher = null;
    });
  } catch (err) {
    console.warn('Request file watcher unavailable, using fallback polling:', err);
  }

  fallback = setInterval(onChange, 15_000);
  fallback.unref?.();

  // Catch a request that was written before the watcher existed.
  onChange();

  return () => {
    watcher?.close();
    watcher = null;
    if (fallback) clearInterval(fallback);
    fallback = null;
  };
}

function getCompanionCommand(): CompanionCommand | null {
  try {
    if (!fs.existsSync(COMPANION_REQUEST_FILE)) return null;
    const parsed = JSON.parse(readText(COMPANION_REQUEST_FILE, 256_000));
    return isValidCompanionCommand(parsed) ? parsed : null;
  } catch (error) {
    console.warn('Unable to read Companion command:', error);
    return null;
  }
}

function acknowledgeCompanionCommand(id: string): boolean {
  const command = getCompanionCommand();
  if (!command || command.id !== id) return false;
  try {
    fs.unlinkSync(COMPANION_REQUEST_FILE);
    return true;
  } catch (error) {
    console.warn('Unable to acknowledge Companion command:', error);
    return false;
  }
}

function notifyCompanionCommandIfPresent(): void {
  const command = getCompanionCommand();
  if (command) {
    // The window asks before a link may change a note.
    mainWindowState?.show();
    sendToRenderer('control:companionCommand', command);
  }
}

function startCompanionRequestWatcher(): void {
  if (stopCompanionRequestWatcher) return;
  stopCompanionRequestWatcher = watchRequestFile(
    COMPANION_REQUEST_FILE,
    notifyCompanionCommandIfPresent
  );
}

// The brand mark ships in two Icon Composer appearance variants. The renderer
// tells us which one matches the app's active theme; until then we fall back to
// the macOS system appearance.
let dockIconDarkPreference: boolean | null = null;

function getAppLogoPath(): string | undefined {
  const appPath = app.getAppPath();
  const dark =
    dockIconDarkPreference ?? (process.platform === 'darwin' && nativeTheme.shouldUseDarkColors);
  const variant = dark ? 'AppIcon-Dark' : 'AppIcon-Default';
  const variantCandidates = [
    path.join(appPath, 'src/assets', `${variant}.png`),
    path.join(process.resourcesPath, 'assets', `${variant}.png`),
    path.join(appPath, 'src/assets', `${variant}.icns`),
    path.join(process.resourcesPath, 'assets', `${variant}.icns`),
    path.join(__dirname, '../../../src/assets', `${variant}.png`),
  ];
  const preferred = variantCandidates.find((p) => fs.existsSync(p));
  if (preferred) return preferred;

  const iconCandidates = [
    path.join(__dirname, '../../../src/assets/logo.png'),
    path.join(appPath, 'src/assets', 'logo.png'),
    path.join(process.resourcesPath, 'assets', 'logo.png'),
    path.join(appPath, 'src/assets/icons', 'icon.png'),
    path.join(appPath, 'src/assets/icons', 'icon-1024.png'),
  ];
  return iconCandidates.find((p) => fs.existsSync(p));
}

function loadAppIcon() {
  const iconPath = getAppLogoPath();
  return iconPath ? nativeImage.createFromPath(iconPath) : undefined;
}

/** Enough for the largest Dock on a Retina screen. */
const DOCK_ICON_PX = 512;
let dockProgress: number | null = null;

const fillDockIcon = calmProgress(progress => {
  dockProgress = progress;
  applyAppDockIcon();
});

/** The logo in the Dock fills up with the timer. Windows has its own bar on the taskbar button. */
function showTimerProgress(progress: number | null) {
  if (IS_MAC) fillDockIcon(progress);
  else if (IS_WINDOWS && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setProgressBar(progress ?? -1, { mode: currentTrayInfo?.isPaused ? 'paused' : 'normal' });
  }
}

function applyAppDockIcon(windowIcon?: Electron.NativeImage) {
  if (!IS_MAC || !app.dock) return;
  try {
    const icon = windowIcon ?? loadAppIcon();
    if (!icon || icon.isEmpty()) return;
    if (dockProgress === null) return app.dock.setIcon(icon);
    const size = { width: DOCK_ICON_PX, height: DOCK_ICON_PX };
    const small = icon.resize({ ...size, quality: 'best' });
    app.dock.setIcon(nativeImage.createFromBitmap(fillLogo({ data: small.toBitmap(), ...size }, dockProgress), size));
  } catch (err) {
    console.warn('Unable to set dock icon:', err);
  }
}

// Keep the Dock icon in sync with the system appearance so the dark mark shows
// in dark mode and the default mark shows in light mode.
function watchSystemAppearanceForDockIcon() {
  if (process.platform !== 'darwin') return;
  nativeTheme.on('updated', () => {
    // The renderer's theme choice wins once it has told us; otherwise follow
    // the system.
    if (dockIconDarkPreference === null) applyAppDockIcon();
  });
}

function createMainWindow() {
  const appIcon = loadAppIcon();
  if (appIcon) applyAppDockIcon(appIcon);

  const target = captureTarget ?? resolveCaptureTarget();

  const stateFile = dataPath('window-state.json');
  const { bounds, maximized } = readWindowState(stateFile, screen);
  mainWindow = new BrowserWindow({
    ...bounds,
    ...MAIN_WINDOW_MIN_SIZE,
    title: 'Control',
    icon: appIcon,
    ...(IS_MAC
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 18, y: 18 },
        }
      : {}),
    ...(IS_WINDOWS ? { autoHideMenuBar: true } : {}),
    backgroundColor: startingTheme() === 'light' ? '#f8fafc' : '#090a0f',
    show: false,
    fullscreen: false,
    fullscreenable: true,
    webPreferences: {
      preload: target.preloadPath,
      additionalArguments: IS_WINDOWS_PORTABLE ? ['--control-portable'] : [],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindowState = manageWindowState(mainWindow, stateFile, maximized, screen, !systemPreferences.getAnimationSettings().prefersReducedMotion);

  if (IS_WINDOWS) {
    mainWindow.setMenuBarVisibility(false);
  }

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error('Control renderer failed to load:', errorCode, errorDescription, validatedURL);
  });

  mainWindow.webContents.on('did-finish-load', () => {
    console.log('Control renderer loaded successfully.');
    notifyPurposeSessionIfPresent();
    softwareUpdates?.confirmRunningVersion();
  });

  const document = target.devUrl ?? pathToFileURL(target.filePath!).href;
  bindRenderer(mainWindow.webContents, document);
  void mainWindow.loadURL(document);

  mainWindow.on('close', (e) => {
    if (isQuitting) {
      return;
    }

    const isActive = currentTrayInfo && currentTrayInfo.isActive;
    if (isActive) {
      // If a control session is actively running, show the confirmation modal without time restriction
      e.preventDefault();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindowState?.show();
        mainWindow.webContents.send('control:triggerLeaveModal');
      }
    } else {
      // No active session: keep the tray app alive on macOS and Windows.
      if (IS_MAC || (IS_WINDOWS && tray && !tray.isDestroyed())) {
        e.preventDefault();
        mainWindow?.hide();
      }
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    mainWindowState = null;
    showTimerProgress(null);
  });

  mainWindow.on('focus', () => {
    googleSync.onWindowFocus();
  });
}

/** Bring the window forward, then tell it what was chosen in a menu. */
function sendFromMenu(channel: 'control:openFeedback' | 'control:menuCommand', command?: MenuCommand): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindowState?.show();
  const contents = mainWindow.webContents;
  const send = () => contents.send(channel, command);
  if (contents.isLoadingMainFrame()) contents.once('did-finish-load', send);
  else send();
}

const menuState: MenuState = { language: 'en', session: 'none' };

/** Building the menu again closes one that is open, so only when it really changes. */
function updateApplicationMenu(change: Partial<MenuState>): void {
  if ((Object.keys(change) as (keyof MenuState)[]).every(key => change[key] === menuState[key])) return;
  Object.assign(menuState, change);
  createApplicationMenu();
}

function createApplicationMenu(): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(menuState, {
    mac: IS_MAC,
    appName: app.name,
    quit: () => requestQuit(),
    feedback: () => sendFromMenu('control:openFeedback'),
    send: (command) => {
      // The quick note window has its own text to undo.
      const focused = BrowserWindow.getFocusedWindow();
      if (focused && focused !== mainWindow && (command === 'undo' || command === 'redo')) focused.webContents[command]();
      // The timer already listens for this one, as it does for the icon in the menu bar.
      else if (command === 'startOrPause' && menuState.session !== 'none') sendToRenderer('control:trayAction', 'togglePause');
      else sendFromMenu('control:menuCommand', command);
    },
  })));
}

import { menuTemplate, type MenuState } from './applicationMenu';
import type { MenuCommand } from '../../src/desktop/types/menu';
import { TraySessionInfo } from '../../src/desktop/types';

let currentTrayInfo: TraySessionInfo | null = null;
let lastMenuKey = '';
let lastTitle = '';
let lastTooltip = '';

async function unblockFromTray(): Promise<void> {
  if (isolatedUiTest) return;
  const result = await sessionBlocking.stopAll();
  const body = result.success ? 'All distraction blocks disabled.' :
    result.error || 'Some distractions are still blocked. Try again in Control.';
  if (Notification.isSupported()) new Notification({ title: 'Control', body }).show();
}

function updateTrayMenu(info?: TraySessionInfo | null) {
  if (!tray) return;
  if (info !== undefined) {
    currentTrayInfo = info;
  }

  const active = !!(currentTrayInfo && currentTrayInfo.isActive);

  if (active && currentTrayInfo) {
    const timeStr = currentTrayInfo.timeRemainingStr || '';
    const taskTitle = currentTrayInfo.currentTaskTitle ? `Task: ${currentTrayInfo.currentTaskTitle}` : 'No active task';
    const remainingCount = currentTrayInfo.remainingTasksCount !== undefined ? `${currentTrayInfo.remainingTasksCount} tasks remaining` : '';
    const modeName = currentTrayInfo.modeName || 'Control';
    const titleToSet = timeStr ? ` ${timeStr}` : '';
    const tooltipToSet = `Control — ${timeStr} (${modeName})`;

    if (titleToSet !== lastTitle) {
      lastTitle = titleToSet;
      try {
        if (IS_MAC) {
          tray.setTitle(titleToSet, { fontType: 'monospacedDigit' });
        }
      } catch {}
    }

    if (tooltipToSet !== lastTooltip) {
      lastTooltip = tooltipToSet;
      try {
        tray.setToolTip(tooltipToSet);
      } catch {}
    }

    // Only rebuild the context menu when the actionable/descriptive items change.
    // Rebuilding every second causes macOS status item flickering!
    const menuKey = `active_${currentTrayInfo.isPaused}_${taskTitle}_${remainingCount}_${modeName}`;
    if (menuKey !== lastMenuKey) {
      lastMenuKey = menuKey;

      const menuTemplate: Electron.MenuItemConstructorOptions[] = [
        {
          label: `${modeName} Session`,
          enabled: false,
        },
        {
          label: taskTitle,
          enabled: false,
        },
      ];

      if (remainingCount) {
        menuTemplate.push({
          label: remainingCount,
          enabled: false,
        });
      }

      menuTemplate.push(
        { type: 'separator' },
        {
          label: currentTrayInfo.isPaused ? 'Resume Session' : 'Pause Session',
          click: () => {
            mainWindow?.webContents.send('control:trayAction', 'togglePause');
          },
        },
        {
          label: 'Next Task',
          click: () => {
            mainWindow?.webContents.send('control:trayAction', 'nextTask');
          },
        },
        {
          label: 'End Session',
          click: () => {
            mainWindow?.webContents.send('control:trayAction', 'endSession');
          },
        },
        { type: 'separator' },
        {
          label: 'Quick Note…',
          click: () => {
            openCapture();
          },
        },
        {
          label: 'Open Control',
          click: () => {
            if (mainWindow) {
              mainWindowState?.show();
            } else {
              createMainWindow();
            }
          },
        },
        {
          label: 'Emergency Unblock Distractions',
          click: unblockFromTray,
        },
        { type: 'separator' },
        {
          label: 'Quit Control',
          click: () => requestQuit(),
        }
      );

      const contextMenu = Menu.buildFromTemplate(menuTemplate);
      tray.setContextMenu(contextMenu);
    }
  } else {
    if (lastTitle !== '') {
      lastTitle = '';
      try {
        tray.setTitle('');
      } catch {}
    }
    const tooltipToSet = 'Control — Personal Study System';
    if (tooltipToSet !== lastTooltip) {
      lastTooltip = tooltipToSet;
      try {
        tray.setToolTip(tooltipToSet);
      } catch {}
    }

    const menuKey = 'ready';
    if (menuKey !== lastMenuKey) {
      lastMenuKey = menuKey;
      const contextMenu = Menu.buildFromTemplate([
        {
          label: 'Control — Ready',
          enabled: false,
        },
        { type: 'separator' },
        {
          label: 'Quick Note…',
          click: () => {
            openCapture();
          },
        },
        {
          label: 'Open Control',
          click: () => {
            if (mainWindow) {
              mainWindowState?.show();
            } else {
              createMainWindow();
            }
          },
        },
        {
          label: 'Emergency Unblock Distractions',
          click: unblockFromTray,
        },
        { type: 'separator' },
        {
          label: 'Quit Control',
          click: () => requestQuit(),
        },
      ]);
      tray.setContextMenu(contextMenu);
    }
  }
}

const FALLBACK_TRAY_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAABIAAAASCAYAAABWzo5XAAAABGdBTUEAALGPC/xhBQAAACBjSFJNAAB6JgAAgIQAAPoAAACA6AAAdTAAAOpgAAA6mAAAF3CculE8AAAAeGVYSWZNTQAqAAAACAAEARoABQAAAAEAAAA+ARsABQAAAAEAAABGASgAAwAAAAEAAgAAh2kABAAAAAEAAABOAAAAAAAAAJAAAAABAAAAkAAAAAEAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAEqADAAQAAAABAAAAEgAAAABIJAr0AAAACXBIWXMAABYlAAAWJQFJUiTwAAACmmlUWHRYTUw6Y29tLmFkb2JlLnhtcAAAAAAAPHg6eG1wbWV0YSB4bWxuczp4PSJhZG9iZTpuczptZXRhLyIgeDp4bXB0az0iWE1QIENvcmUgNi4wLjAiPgogICA8cmRmOlJERiB4bWxuczpyZGY9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMiPgogICAgICA8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0iIgogICAgICAgICAgICB4bWxuczp0aWZmPSJodHRwOi8vbnMuYWRvYmUuY29tL3RpZmYvMS4wLyIKICAgICAgICAgICAgeG1sbnM6ZXhpZj0iaHR0cDovL25zLmFkb2JlLmNvbS9leGlmLzEuMC8iPgogICAgICAgICA8dGlmZjpYUmVzb2x1dGlvbj4xNDQ8L3RpZmY6WFJlc29sdXRpb24+CiAgICAgICAgIDx0aWZmOllSZXNvbHV0aW9uPjE0NDwvdGlmZjpZUmVzb2x1dGlvbj4KICAgICAgICAgPHRpZmY6UmVzb2x1dGlvblVuaXQ+MjwvdGlmZjpSZXNvbHV0aW9uVW5pdD4KICAgICAgICAgPGV4aWY6UGl4ZWxZRGltZW5zaW9uPjM2PC9leGlmOlBpeGVsWURpbWVuc2lvbj4KICAgICAgICAgPGV4aWY6UGl4ZWxYRGltZW5zaW9uPjM2PC9leGlmOlBpeGVsWERpbWVuc2lvbj4KICAgICAgICAgPGV4aWY6Q29sb3JTcGFjZT4xPC9leGlmOkNvbG9yU3BhY2U+CiAgICAgIDwvcmRmOkRlc2NyaXB0aW9uPgogICA8L3JkZjpSREY+CjwveDp4bXBtZXRhPgoK3TUEAAABAklEQVQ4EWNgGGyAEYeD9IDi9kCsBsT/gfgaEB8A4htATBQQBaqaCcSfgBhkADJ+B+R3AzEfEOMFIkDZw0AM0/wcyN4DxPuA+A2S+EYgmx+IsQKQF+cBMciQP0DcCcRSQAwSZwZiRSCeAcQwS8KAbKzACCj6DYhBCtuwqoAI1gGp9UAsi0tNBVARZMhDIAaFEz6gCpS0BWImbIoWAAVBBm3BJokkBgrHu0D8F4ijkcThpoIMAQFQmFAEyoG6qeI15MBux+OkWqAc3sAGeWku1FW/gTQo+qWBGCROUvQD1TMQmyA3ANXiTJAgg0CAUBbpAqrhBatEI3DFEsWZFs2eAeACACSJR86fJ6hvAAAAAElFTkSuQmCC';

function getTrayIcon(): Electron.NativeImage {
  const appPath = app.getAppPath();
  const candidates = IS_WINDOWS
    ? [
        path.join(appPath, 'src/assets/icons', 'icon-32.png'),
        path.join(process.resourcesPath, 'icons', 'icon-32.png'),
        path.join(__dirname, '../../../src/assets/icons/icon-32.png'),
        path.join(appPath, 'src/assets', 'logo.png'),
        path.join(process.resourcesPath, 'assets', 'logo.png'),
      ]
    : [
        path.join(appPath, 'src/assets', 'trayTemplate.png'),
        path.join(process.resourcesPath, 'assets', 'trayTemplate.png'),
        path.join(__dirname, '../../../src/assets/trayTemplate.png'),
        path.join(__dirname, 'assets/trayTemplate.png'),
        path.join(appPath, 'src/assets/icons', 'icon-32.png'),
        path.join(process.resourcesPath, 'icons', 'icon-32.png'),
      ];
  const found = candidates.find((p) => fs.existsSync(p));
  let img: Electron.NativeImage | null = null;
  if (found) {
    img = nativeImage.createFromPath(found);
  }
  if (!img || img.isEmpty()) {
    img = nativeImage.createFromBuffer(Buffer.from(FALLBACK_TRAY_BASE64, 'base64'));
  }
  if (img && !img.isEmpty()) {
    const size = IS_WINDOWS ? 32 : 18;
    img = img.resize({ width: size, height: size });
    if (IS_MAC) {
      img.setTemplateImage(true);
    }
  }
  return img;
}

function createTray() {
  const icon = getTrayIcon();

  try {
    tray = new Tray(icon);
    updateTrayMenu(null);

    tray.on('click', () => {
      if (mainWindow) {
        mainWindowState?.show();
      } else {
        createMainWindow();
      }
    });
  } catch (err) {
    console.warn('Tray creation failed:', err);
  }
}

function setupLaunchAtLogin(enabled: boolean): boolean {
  // Never register the temporary portable binary or a development Electron.exe.
  if (isolatedUiTest || IS_WINDOWS_PORTABLE || (IS_WINDOWS && !app.isPackaged)) return false;
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
    });

    // macOS additionally gets a LaunchAgent so the login item survives
    // rebuilds of the .app bundle path.
    if (!IS_MAC) return true;

    const launchAgentsDir = path.join(os.homedir(), 'Library', 'LaunchAgents');
    const plistPath = path.join(launchAgentsDir, 'com.control.studyapp.plist');

    if (enabled) {
      if (!fs.existsSync(launchAgentsDir)) {
        fs.mkdirSync(launchAgentsDir, { recursive: true });
      }

      const execPath = process.execPath.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const plistContent = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.control.studyapp</string>
    <key>ProgramArguments</key>
    <array>
        <string>${execPath}</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>ProcessType</key>
    <string>Interactive</string>
</dict>
</plist>`;
      atomicText(plistPath, plistContent);
    } else {
      if (fs.existsSync(plistPath)) {
        fs.unlinkSync(plistPath);
      }
    }
    return true;
  } catch (e) {
    console.warn('Launch agent setup notice:', e);
    return false;
  }
}

let hapticProcess: ChildProcessWithoutNullStreams | null = null;
let lastHaptic = 0;
function playPickerHaptic(): boolean {
  if (!IS_MAC || isolatedUiTest) return false;
  const now = Date.now();
  if (now - lastHaptic < 45) return true;
  lastHaptic = now;
  if (!hapticProcess || hapticProcess.exitCode !== null) {
    const executable = app.isPackaged
      ? path.join(process.resourcesPath, 'haptics', 'control-haptics')
      : path.join(app.getAppPath(), 'build', 'haptics', 'control-haptics');
    if (!fs.existsSync(executable)) return false;
    const child = spawn(executable, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    child.on('error', () => { if (hapticProcess === child) hapticProcess = null; });
    child.stdin.on('error', () => { if (hapticProcess === child) hapticProcess = null; });
    child.on('exit', () => { if (hapticProcess === child) hapticProcess = null; });
    hapticProcess = child;
  }
  hapticProcess.stdin.write('\n');
  return true;
}
app.on('will-quit', () => { hapticProcess?.kill(); });

/** Drop Google links to items a recovery left out, so sync never deletes them in Google. */
function keepLinksAfterRecovery(): void {
  if (localStore.needsLinkCheck && googleSync.keepMissingInGoogle()) localStore.markLinksKept();
}

/** Everything paused checks again by itself whether it may run. */
function resumeAfterRecovery(): void {
  keepLinksAfterRecovery();
  googleSync.pushStatus();
  googleSync.onLocalDataSaved();
  autoExec.onLocalDataSaved();
}

function registerStoreIpc() {
  validatedHandle('control:storeHealth', () => localStore.health);
  validatedHandle('control:storeCopies', () => localStore.copies());
  validatedHandle('control:retryLoad', () => {
    const health = localStore.retry();
    if (health.outcome !== 'failed') {
      localStore.makeLaunchCopies(app.getVersion());
      resumeAfterRecovery();
    }
    return health;
  });
  validatedHandle('control:retrySave', () => localStore.flush());
  const replace = (change: () => boolean): IpcActionResult => {
    if (localStore.get().activeSession) return { success: false, error: 'Finish your focus session first.' };
    if (googleSync.busy) return { success: false, error: 'Google is syncing. Try again in a moment.' };
    if (!change()) return { success: false, error: 'Control could not open this copy. Your files were not changed.' };
    keepLinksAfterRecovery();
    return { success: true };
  };
  validatedHandle('control:restoreCopy', id => replace(() => localStore.restoreCopy(id)));
  validatedHandle('control:startEmpty', () => replace(() => localStore.startEmpty()));
  validatedHandle('control:confirmRecovery', (): IpcActionResult => {
    keepLinksAfterRecovery();
    if (!localStore.confirmRecovery()) {
      return { success: false, error: 'Control could not protect your Google items yet, so sync stays paused. Try again in a moment.' };
    }
    resumeAfterRecovery();
    return { success: true };
  });
  localStore.onHealthChange = health => sendToRenderer('control:storeHealthChanged', health);
}

function setupIpc() {
  validatedHandle('control:timePickerHaptic', playPickerHaptic);
  const refreshVaultWatchers = registerVaultIpc(() => mainWindow, sendToRenderer, () => localStore.paused);
  registerAccountIpc();
  registerLegalIpc();
  registerLinkIpc();
  // Google Calendar sync (status, OAuth, sync-now, renderer apply round-trip)
  googleSync.registerIpc();
  // Feedback and opt-in telemetry (no credentials are exposed to the renderer)
  feedbackService.registerIpc();
  // Automatic study-day execution (scheduler status, session round-trips)
  autoExec.registerIpc();
  validatedHandle('control:getData', async () => {
    return localStore.readByWindow();
  });
  registerStoreIpc();

  const onDataSaved = (data: ControlAppData) => {
    refreshVaultWatchers(data.settings.obsidian);
    googleSync.onLocalDataSaved();
    autoExec.onLocalDataSaved();
    publishWidgetState();
  };

  validatedHandle('control:saveData', (data, durable): SaveReply => {
    // A failed immediate write is still accepted and retried like any other.
    if (!((durable && localStore.commit(data)) || localStore.save(data))) {
      return { status: 'failed', problem: localStore.problem ?? { reason: 'blocked' } };
    }
    onDataSaved(localStore.get());
    const problem = localStore.problem;
    const status = localStore.hasUnwrittenChanges ? 'queued' : 'written';
    return problem ? { status, problem } : { status };
  });
  const publishCommittedData = () => {
    setImmediate(() => {
      try { onDataSaved(localStore.get()); }
      catch (error) { console.warn('Could not publish committed data:', error); }
    });
    return true;
  };
  validatedSyncHandle('control:commitWorkspace', data => localStore.commit(data) && publishCommittedData());
  validatedSyncHandle('control:restoreBackup', (data, replace) => {
    if (localStore.get().activeSession) return false;
    return !replace || (googleSync.restoring(data, () => localStore.restore(data)) && publishCommittedData());
  });
  validatedHandle('control:openBackupFolder', async () => (await shell.openPath(localStore.ensureBackupDir())) === '');
  validatedSyncHandle('control:google:saveApplied', (data, requestId) => {
    return googleSync.canSaveApplied(requestId) && localStore.commitGoogleChanges(data) && publishCommittedData();
  });
  validatedSyncHandle('control:spazioSave', change => {
    return localStore.saveDurably(change) && publishCommittedData();
  });
  validatedHandle('control:spazioReady', () => spazioBridge.ready());
  validatedHandle('control:spazioReply', (id, reply) => spazioBridge.reply(id, reply));

  validatedHandle('control:startBlocking', async (domains: string[], strategy: BlockingStrategy) => {
    sessionBlocking.invalidate();
    return await blocker.startBlocking(domains, strategy);
  });

  validatedHandle('control:stopBlocking', async () => {
    sessionBlocking.invalidate();
    return await blocker.stopBlocking();
  });

  validatedHandle('control:getBlockerStatus', async () => {
    return await blocker.refreshStatus();
  });

  validatedHandle('control:startAppBlocking', async (apps: string[]) => {
    sessionBlocking.invalidate();
    return await appBlocker.startBlocking(apps);
  });

  validatedHandle('control:stopAppBlocking', async () => {
    sessionBlocking.invalidate();
    return await appBlocker.stopBlocking();
  });

  validatedHandle('control:getAppBlockerStatus', async () => {
    return appBlocker.getStatus();
  });

  // Declarative session state: safe to re-send on every render/remount.
  validatedHandle('control:syncSessionBlocking', async (request: SessionBlockingRequest) => {
    if (isQuitting || isolatedUiTest) return sessionBlocking.getLastResult();
    return await sessionBlocking.sync(request);
  });

  validatedHandle('control:stopSessionBlocking', async () => {
    if (isolatedUiTest) return sessionBlocking.getLastResult();
    return await sessionBlocking.stopAll();
  });

  validatedHandle('control:getBlockerHelperStatus', async () => {
    return await blocker.getHelperStatus();
  });

  validatedHandle('control:installBlockerHelper', async () => {
    return await blocker.installHelper();
  });

  validatedHandle('control:removeBlockerHelper', async () => {
    sessionBlocking.invalidate();
    return await blocker.removeHelper();
  });

  validatedHandle('control:installedApps', () => appBlocker.installedApps());
  validatedHandle('control:installedAppIcon', (appPath: string) => appBlocker.installedAppIcon(appPath));

  validatedHandle('control:updateTraySession', async (info: TraySessionInfo) => {
    updateTrayMenu(info);
    updateApplicationMenu({ session: !info.isActive ? 'none' : info.isPaused ? 'paused' : 'running' });
    showTimerProgress(info.isActive ? info.progress ?? null : null);
    // Session ticks are the freshest signal for the live-timer widget.
    publishWidgetState();
    return { success: true } as const;
  });

  validatedHandle('control:sendNotification', async (title: string, body: string) => {
    if (Notification.isSupported()) {
      new Notification({
        title: typeof title === 'string' ? title.slice(0, 120) || 'Control' : 'Control',
        body: typeof body === 'string' ? body.slice(0, 500) : '',
      }).show();
    }
    return { success: true } as const;
  });

  // The renderer owns the light/dark theme; mirror it onto the Dock icon so the
  // brand mark matches the app, not necessarily the OS.
  validatedHandle('control:setDockIconAppearance', async (isDark: boolean) => {
    dockIconDarkPreference = !!isDark;
    applyAppDockIcon();
    return { success: true } as const;
  });

  validatedHandle('control:setMenuLanguage', (language) => {
    updateApplicationMenu({ language });
    return true;
  });

  validatedHandle('control:exportToIcs', async (blocks: ScheduleBlock[]) => {
    return await calendarManager.exportToIcs(blocks);
  });

  validatedHandle('control:setLaunchAtLogin', setupLaunchAtLogin);

  validatedHandle('control:openSelfControl', async (blocklist: string[], minutes: number) => {
    sessionBlocking.invalidate();
    return await blocker.startSelfControl(blocklist, minutes);
  });

  validatedHandle('control:minimizeToTray', async () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (IS_WINDOWS && (!tray || tray.isDestroyed())) mainWindow.minimize();
      else mainWindow.hide();
    }
    return { success: true } as const;
  });

  validatedHandle('control:activitySetEnabled', async (enabled: boolean) => {
    try {
      if (enabled && !isolatedUiTest) activityTracker.start();
      else activityTracker.stop();
      return { success: true, running: activityTracker.running };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  registerQuickNoteIpc({
    store: localStore,
    target: () => captureTarget || resolveCaptureTarget(),
    notifyNotesChanged: (notes: Note[]) => sendToRenderer('control:notesChanged', notes),
  });

  validatedHandle('control:getPurposeSessionRequest', async () => {
    return getPurposeSessionRequest();
  });

  validatedHandle('control:acknowledgePurposeSessionRequest', async (id: string) => {
    return acknowledgePurposeSessionRequest(id);
  });

  validatedHandle('control:getCompanionCommand', async () => {
    return getCompanionCommand();
  });

  validatedHandle('control:acknowledgeCompanionCommand', async (id: string) => {
    return acknowledgeCompanionCommand(id);
  });

  validatedHandle('control:requestQuit', () => {
    requestQuit();
    return { success: true } as const;
  });

  validatedHandle('control:confirmQuit', () => {
    requestQuit(true);
    return { success: true } as const;
  });

  return refreshVaultWatchers;
}

// Allow audio cues and alarms to play without strict Chromium autoplay restrictions
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Windows notifications/grouping and taskbar identity.
if (IS_WINDOWS) {
  app.setAppUserModelId('com.control.studyapp');
}

// System-wide control API: control://control?mode=<mode id or name>&task=<text>
// (pre-rename control://focus?… links are still accepted).
// Shortcuts.app can open URLs, so personal automations come free.
// The single-instance lock lives in the fast bootstrap (`main.ts`), before this
// heavy module is imported. Register for events it queued for us.
onSecondInstance((argv) => {
  mainWindowState?.show();
  // Windows/Linux deliver control:// links as command-line arguments.
  const url = argv.find((arg) => /^control:\/\//i.test(arg));
  if (url) handleControlUrl(url);
  notifyPurposeSessionIfPresent();
});
onOpenUrl(handleControlUrl);

function handleControlUrl(url: string): void {
  const parsed = parseControlLink(url);
  if (!parsed) return;
  const action = parsed.hostname;
  if (action === 'companion') {
    const command = parseCompanionUrl(url);
    if (!command) return;
    try {
      fs.mkdirSync(path.dirname(COMPANION_REQUEST_FILE), { recursive: true });
      atomicText(COMPANION_REQUEST_FILE, JSON.stringify(command));
    } catch (err) {
      console.warn('Unable to write Companion command:', err);
      return;
    }
    notifyCompanionCommandIfPresent();
    return;
  }
  if (action !== 'control' && action !== 'focus') return;
  const mode = (parsed.searchParams.get('mode') || '').trim();
  const task = (parsed.searchParams.get('task') || '').trim();
  if ((!mode && !task) || mode.length > 160 || task.length > 4096) return;
  const request: PurposeSessionRequest = {
    version: 2,
    id: `url-${Date.now()}`,
    createdAt: new Date().toISOString(),
    modeId: mode,
    purpose: task,
  };
  try {
    fs.mkdirSync(path.dirname(PURPOSE_REQUEST_FILE), { recursive: true });
    if (!purposeSessionRequest(request)) return;
    atomicText(PURPOSE_REQUEST_FILE, JSON.stringify(request));
  } catch (err) {
    console.warn('Unable to write URL session request:', err);
    return;
  }
  mainWindowState?.show();
  notifyPurposeSessionIfPresent();
}

// App lifecycle
app.whenReady().then(() => {
  // Initialize after Electron is ready so OAuth storage can use the OS key store.
  // Google-derived workspace data is encrypted with the OS key store, usable only after ready.
  localStore.unlock(makeSafeStorageCipher());
  localStore.makeLaunchCopies(app.getVersion());
  googleSync = new GoogleSyncService({
    getWindow: () => mainWindow,
    getData: () => localStore.get(),
    localDataState: () => localStore.googleDataState,
    discardLocalData: () => localStore.discardGoogleData(),
    paused: () => localStore.paused,
  });
  keepLinksAfterRecovery();
  watchSystemAppearanceForDockIcon();
  captureTarget = resolveCaptureTarget();
  const quickNoteAccelerator = isolatedUiTest ? null : registerQuickNoteShortcut(openCapture);
  if (quickNoteAccelerator) {
    console.log(`Quick-note shortcut registered: ${quickNoteAccelerator}`);
  } else {
    console.warn('Quick-note global shortcut unavailable (already taken). Tray item still works.');
  }
  if (app.isPackaged && !isolatedUiTest && !IS_WINDOWS_PORTABLE) {
    try {
      if (!app.isDefaultProtocolClient('control')) {
        app.setAsDefaultProtocolClient('control');
      }
    } catch (err) {
      console.warn('Unable to register control:// protocol:', err);
    }
  }

  // Windows app search gets real icons through Electron's shell integration.
  if (IS_WINDOWS) {
    appBlocker.setIconProvider(async (appPath) => {
      const icon = await app.getFileIcon(appPath, { size: 'normal' });
      return icon.isEmpty() ? '' : icon.toDataURL();
    });
  }

  const refreshVaultWatchers = setupIpc();
  softwareUpdates = createSoftwareUpdates(
    supportsSoftwareUpdates(isolatedUiTest),
    status => sendToRenderer('control:updates:changed', status),
    restartForUpdate,
    () => { isQuitting = false; quitCleanupComplete = false; },
  );
  createMainWindow();
  powerMonitor.on('resume', () => sendToRenderer('control:systemResume'));
  if (!isolatedUiTest) spazioBridge.start();
  createApplicationMenu();
  createTray();

  // Cold-start control:// link (Windows/Linux pass it as an argv entry).
  const launchUrl = process.argv.find((arg) => /^control:\/\//i.test(arg));
  if (launchUrl) {
    setTimeout(() => handleControlUrl(launchUrl), 300);
  }

  if (!isolatedUiTest) {
    startPurposeRequestWatcher();
    startCompanionRequestWatcher();
    googleSync.start();
    autoExec.start();
  }
  // Publish widget state immediately and keep it fresh for the native widgets.
  if (IS_MAC) {
    publishWidgetState();
    widgetStatePoller = setInterval(publishWidgetState, 15000);
  }

  const appData = localStore.get();
  const settings = appData.settings;
  if (settings.launchAtLogin && !isolatedUiTest) {
    setupLaunchAtLogin(true);
  }

  // Blocking is main-process authoritative. Resume a persisted session (or
  // clean up a stale hosts section left by a crash) before the renderer loads.
  if (!isolatedUiTest) void (async () => {
    try {
      const result = await sessionBlocking.reconcileAtStartup(appData.activeSession, settings);
      if (result.error) console.warn('Session blocking reconciliation:', result.error);
    } catch (err) {
      console.warn('Session blocking reconciliation failed:', err);
    }
  })();

  refreshVaultWatchers(settings.obsidian);

  // Distraction autopsy: log apps terminated while blocking is active.
  appBlocker.setKillListener((appName) => {
    sendToRenderer('control:distractionBlocked', { t: Date.now(), kind: 'app', name: appName });
  });
  // The renderer starts time tracking, unless it is turned off, once it can receive samples.
  // Five minutes without a key press or mouse move counts as being away.
  activityTracker.setAwayCheck(() => ['idle', 'locked'].includes(powerMonitor.getSystemIdleState(300)));
  powerMonitor.on('suspend', () => activityTracker.pause());
  powerMonitor.on('lock-screen', () => activityTracker.pause());
  activityTracker.setListener((point) => {
    sendToRenderer('control:activitySample', point);
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    } else {
      mainWindowState?.show();
    }
  });
});

app.on('before-quit', (e) => {
  if (quitCleanupComplete) {
    showTimerProgress(null);
    spazioBridge.stop();
    cancelAccountSignIn();
    try { googleSync?.stop(); } catch { /* ignore */ }
    try { autoExec.stop(); } catch { /* ignore */ }
    try { activityTracker.stop(); } catch { /* ignore */ }
    try { unregisterQuickNoteShortcut(); } catch { /* ignore */ }
    try { plannerMarkdown.stopWatching(); } catch { /* ignore */ }
    try { obsidianManager.stopWatching(); } catch { /* ignore */ }
    try { stopPurposeRequestWatcher?.(); } catch { /* ignore */ }
    stopPurposeRequestWatcher = null;
    try { stopCompanionRequestWatcher?.(); } catch { /* ignore */ }
    stopCompanionRequestWatcher = null;
    try { clearInterval(widgetStatePoller as unknown as NodeJS.Timeout); } catch { /* ignore */ }
    widgetStatePoller = null;
    // The debounced store must reach disk before the process exits.
    try { localStore.flushSync(); } catch { /* ignore */ }
    return;
  }

  // Electron fires before-quit again when we resume after asynchronous
  // blocker teardown. Keep duplicate quit requests from bypassing it.
  e.preventDefault();
  requestQuit();
});

app.on('will-quit', () => {
  // Last-chance flush for quit paths that bypass before-quit (crash handlers,
  // auto-updater relaunch, OS logout).
  try { localStore.flushSync(); } catch { /* ignore */ }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
