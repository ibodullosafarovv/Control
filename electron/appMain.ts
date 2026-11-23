import { pathToFileURL } from 'url';
import { atomicText, canUseVault, readText } from './safeFiles';
import { purposeSessionRequest } from './ipcModels';
import { parseControlLink } from './companion';
import { SpazioBridge } from './spazioBridge';
import { validatedHandle, validatedSyncHandle, bindRenderer } from './validatedIpc';
import { app, BrowserWindow, Tray, Menu, Notification, nativeImage, nativeTheme, dialog } from 'electron';
import type { MessageBoxOptions } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { autoUpdater } from 'electron-updater';
import { localStore } from './store';
import { blocker, appBlocker } from './blocker';
import { sessionBlocking } from './sessionBlocking';
import {
  hasBlockingRules,
  readHelperPromptState,
  shouldOfferHelperInstall,
  writeHelperPromptState,
} from './blockingHelperSetup';
import { calendarManager } from './calendar';
import { obsidianManager } from './obsidian';
import { plannerMarkdown } from './plannerMarkdown';
import { GoogleSyncService } from './google/service';
import { AutoExecService } from './autoexec';
import { activityTracker } from './activity';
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
import { IS_MAC, IS_WINDOWS, dataPath } from './platform';
import { onOpenUrl, onSecondInstance } from './appLifecycle';
import { ControlAppData, ScheduleBlock, GoogleCalendarConfig, BlockingStrategy, PurposeSessionRequest, TaskItem, StudyMode, ObsidianConfig, Note, NoteFolder, SessionBlockingRequest } from '../src/types';

let mainWindow: BrowserWindow | null = null;
const spazioBridge = new SpazioBridge(() => mainWindow);
let tray: Tray | null = null;
let isQuitting = false;
let stopPurposeRequestWatcher: (() => void) | null = null;
let stopCompanionRequestWatcher: (() => void) | null = null;
let widgetStatePoller: ReturnType<typeof setInterval> | null = null;
/**
 * Resolves once the one-time "install passwordless helper?" decision is made.
 * Session blocking (startup reconciliation + renderer sync) waits on this so
 * the helper install prompt is always the first and only password dialog.
 */
let helperSetupPromise: Promise<void> = Promise.resolve();

/** Publish the current app state for the native macOS widgets (best-effort). */
function publishWidgetState() {
  if (!IS_MAC) return;
  try {
    writeWidgetState(localStore.get());
  } catch (err) {
    console.warn('Widget state publish failed:', err);
  }
}

/**
 * Required first-launch setup for the passwordless hosts helper.
 * The answer is persisted independently of data.json so a renderer save
 * cannot make the app ask again.
 */
async function offerPasswordlessHelperSetup(): Promise<void> {
  const current = await blocker.getHelperStatus();
  if (current.installed || current.ready) return;

  const options = {
    type: 'warning' as const,
    buttons: ['Enable Passwordless Blocking'],
    defaultId: 0,
    noLink: true,
    title: 'Control — Required setup',
    message: 'Enable passwordless blocking to continue',
    detail:
      'Control changes /etc/hosts when a control session starts, takes a break, or ends. ' +
      'macOS normally asks for your administrator password for each of those changes.\n\n' +
      'Control requires a one-time helper so you enter your Mac password only once. ' +
      'After that, Control can arm and clear its own blocklist without asking again.\n\n' +
      'The helper is root-owned and limited to applying or clearing Control’s managed hosts block.',
  };
  const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  while (true) {
    if (parent && !mainWindow?.isDestroyed()) await dialog.showMessageBox(parent, options);
    else await dialog.showMessageBox(options);

    const offeredAt = new Date().toISOString();
    const result = await blocker.installHelper();
    writeHelperPromptState({
      offeredAt,
      outcome: result.success ? 'installed' : 'failed',
      ...(result.error ? { error: result.error } : {}),
    });

    if (result.success) {
      new Notification({
        title: 'Passwordless blocking is on',
        body: 'Control will no longer ask for your password when sessions start, break, or end.',
      }).show();
      return;
    }

    const retryOptions: MessageBoxOptions = {
      type: 'error',
      buttons: ['Try Again', 'Quit Control'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
      title: 'Control setup is required',
      message: 'Passwordless blocking could not be enabled.',
      detail: result.error || 'Control cannot start without the required privilege helper.',
    };
    const retry = parent
      ? await dialog.showMessageBox(parent, retryOptions)
      : await dialog.showMessageBox(retryOptions);
    if (retry.response !== 0) {
      app.quit();
      return;
    }
  }
}

// Google Calendar two-way sync — main process owns OAuth, tokens and the engine.
const googleSync = new GoogleSyncService({
  getWindow: () => mainWindow,
  getData: () => localStore.get(),
});
const autoExec = new AutoExecService({
  getWindow: () => mainWindow,
  getData: () => localStore.get(),
  showWindow: () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    }
  },
});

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
  const appPath = app.getAppPath();
  const preloadCandidates = [
    path.join(appPath, 'dist-electron/electron/preload.js'),
    path.join(__dirname, 'preload.js'),
    path.join(__dirname, '../preload.js'),
  ];
  const preloadPath = preloadCandidates.find((p) => fs.existsSync(p)) || preloadCandidates[0];
  if (devUrl) {
    return { preloadPath, devUrl };
  }
  const indexCandidates = [
    path.join(appPath, 'dist/index.html'),
    path.join(__dirname, '../../dist/index.html'),
    path.join(__dirname, '../dist/index.html'),
  ];
  const filePath = indexCandidates.find((p) => fs.existsSync(p)) || indexCandidates[0];
  return { preloadPath, filePath };
}

function openCapture(): void {
  if (!captureTarget) return;
  let theme: string | undefined;
  try {
    theme = localStore.get().settings.theme;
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
    if (!mainWindow.isVisible()) {
      mainWindow.show();
    }
    mainWindow.focus();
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
    path.join(appPath, 'assets', `${variant}.png`),
    path.join(process.resourcesPath, 'assets', `${variant}.png`),
    path.join(appPath, 'assets', `${variant}.icns`),
    path.join(process.resourcesPath, 'assets', `${variant}.icns`),
    path.join(__dirname, '../../assets', `${variant}.png`),
    path.join(__dirname, '../assets', `${variant}.png`),
  ];
  const preferred = variantCandidates.find((p) => fs.existsSync(p));
  if (preferred) return preferred;

  const iconCandidates = [
    path.join(appPath, 'icon.png'),
    path.join(appPath, 'logo.png'),
    path.join(process.resourcesPath, 'icon.png'),
    path.join(process.resourcesPath, 'logo.png'),
    path.join(__dirname, '../../icon.png'),
    path.join(__dirname, '../icon.png'),
    path.join(__dirname, 'icon.png'),
    path.join(appPath, 'assets', 'logo.png'),
    path.join(process.resourcesPath, 'assets', 'logo.png'),
    path.join(appPath, 'icons', 'icon.png'),
    path.join(appPath, 'icons', 'icon-1024.png'),
  ];
  return iconCandidates.find((p) => fs.existsSync(p));
}

function applyAppDockIcon() {
  if (process.platform === 'darwin' && app.dock) {
    const iconPath = getAppLogoPath();
    if (iconPath) {
      try {
        const icon = nativeImage.createFromPath(iconPath);
        if (!icon.isEmpty()) {
          app.dock.setIcon(icon);
        }
      } catch (err) {
        console.warn('Unable to set dock icon:', err);
      }
    }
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
  applyAppDockIcon();
  const appLogo = getAppLogoPath();
  const appIcon = appLogo ? nativeImage.createFromPath(appLogo) : undefined;

  const appPath = app.getAppPath();
  const preloadCandidates = [
    path.join(appPath, 'dist-electron/electron/preload.js'),
    path.join(__dirname, 'preload.js'),
    path.join(__dirname, '../preload.js'),
  ];
  const preloadPath = preloadCandidates.find((p) => fs.existsSync(p)) || preloadCandidates[0];

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 820,
    minHeight: 620,
    title: 'Control',
    icon: appIcon,
    ...(IS_MAC
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 18, y: 18 },
        }
      : {}),
    ...(IS_WINDOWS ? { autoHideMenuBar: true } : {}),
    backgroundColor: '#090a0f',
    show: false,
    fullscreen: false,
    fullscreenable: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (IS_WINDOWS) {
    mainWindow.setMenuBarVisibility(false);
  }

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error('Control renderer failed to load:', errorCode, errorDescription, validatedURL);
  });

  mainWindow.webContents.on('did-finish-load', () => {
    console.log('Control renderer loaded successfully.');
    notifyPurposeSessionIfPresent();
  });

  if (devUrl) {
    bindRenderer(mainWindow.webContents, devUrl);
    mainWindow.loadURL(devUrl);
  } else {
    const indexCandidates = [
      path.join(appPath, 'dist/index.html'),
      path.join(__dirname, '../../dist/index.html'),
      path.join(__dirname, '../dist/index.html'),
    ];
    const indexPath = indexCandidates.find((p) => fs.existsSync(p)) || indexCandidates[0];
    bindRenderer(mainWindow.webContents, pathToFileURL(indexPath).href);
    mainWindow.loadFile(indexPath);
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('close', (e) => {
    if (isQuitting) {
      return;
    }

    const isActive = currentTrayInfo && currentTrayInfo.isActive;
    if (isActive) {
      // If a control session is actively running, show the confirmation modal without time restriction
      e.preventDefault();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
        mainWindow.webContents.send('control:triggerLeaveModal');
      }
    } else {
      // No active session: keep the tray app alive on macOS and Windows.
      if (IS_MAC || IS_WINDOWS) {
        e.preventDefault();
        mainWindow?.hide();
      }
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.on('focus', () => {
    googleSync.onWindowFocus();
  });
}

function showIntroduction(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send('control:viewIntroduction');
}

function createApplicationMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(IS_MAC
      ? [{
          label: app.name,
          submenu: [
            { role: 'about' as const },
            { type: 'separator' as const },
            { role: 'services' as const },
            { type: 'separator' as const },
            { role: 'hide' as const },
            { role: 'hideOthers' as const },
            { role: 'unhide' as const },
            { type: 'separator' as const },
            { role: 'quit' as const },
          ],
        }]
      : []),
    {
      label: 'File',
      submenu: [IS_MAC ? { role: 'close' } : { role: 'quit' }],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(IS_MAC
          ? [{ type: 'separator' as const }, { role: 'front' as const }]
          : [{ role: 'close' as const }]),
      ],
    },
    {
      role: 'help',
      submenu: [
        {
          label: 'View Introduction',
          click: showIntroduction,
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

import { TraySessionInfo } from '../src/types';

let currentTrayInfo: TraySessionInfo | null = null;
let lastMenuKey = '';
let lastTitle = '';
let lastTooltip = '';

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
              mainWindow.show();
              mainWindow.focus();
            } else {
              createMainWindow();
            }
          },
        },
        {
          label: 'Emergency Unblock Distractions',
          click: async () => {
            await sessionBlocking.stopAll();
            new Notification({ title: 'Control', body: 'All distraction blocks disabled.' }).show();
          },
        },
        { type: 'separator' },
        {
          label: 'Quit Control',
          click: async () => {
            await sessionBlocking.stopAll();
            app.exit(0);
          },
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
              mainWindow.show();
              mainWindow.focus();
            } else {
              createMainWindow();
            }
          },
        },
        {
          label: 'Emergency Unblock Distractions',
          click: async () => {
            await sessionBlocking.stopAll();
            new Notification({ title: 'Control', body: 'All distraction blocks disabled.' }).show();
          },
        },
        { type: 'separator' },
        {
          label: 'Quit Control',
          click: async () => {
            await sessionBlocking.stopAll();
            app.exit(0);
          },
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
        path.join(appPath, 'icons', 'icon-32.png'),
        path.join(process.resourcesPath, 'icons', 'icon-32.png'),
        path.join(__dirname, '../../icons/icon-32.png'),
        path.join(__dirname, '../icons/icon-32.png'),
        path.join(appPath, 'icon.png'),
        path.join(process.resourcesPath, 'icon.png'),
      ]
    : [
        path.join(appPath, 'assets', 'trayTemplate.png'),
        path.join(process.resourcesPath, 'assets', 'trayTemplate.png'),
        path.join(__dirname, '../../assets/trayTemplate.png'),
        path.join(__dirname, '../assets/trayTemplate.png'),
        path.join(__dirname, 'assets/trayTemplate.png'),
        path.join(appPath, 'icons', 'icon-32.png'),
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
        if (mainWindow.isVisible()) {
          mainWindow.focus();
        } else {
          mainWindow.show();
        }
      } else {
        createMainWindow();
      }
    });
  } catch (err) {
    console.warn('Tray creation failed:', err);
  }
}

function setupLaunchAtLogin(enabled: boolean) {
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
    });

    // macOS additionally gets a LaunchAgent so the login item survives
    // rebuilds of the .app bundle path.
    if (!IS_MAC) return;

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
  } catch (e) {
    console.warn('Launch agent setup notice:', e);
  }
}

// Register IPC Handlers
function setupIpc() {
  // Google Calendar sync (status, OAuth, sync-now, renderer apply round-trip)
  googleSync.registerIpc();
  // Automatic study-day execution (scheduler status, session round-trips)
  autoExec.registerIpc();
  // Keep the Control/<tasks> folder watched so Obsidian edits flow back in
  const ensureTasksWatch = (config: ObsidianConfig | undefined) => {
    if (config?.enabled && canUseVault(config.vaultPath)) {
      obsidianManager.ensureWatching(config, () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('control:tasksFileChanged');
        }
      });
    } else {
      obsidianManager.stopWatching();
    }
  };

  validatedHandle('control:getData', async () => {
    return localStore.get();
  });

  const onDataSaved = (data: ControlAppData) => {
    // Follow vault path changes so Markdown two-way sync stays attached
    try {
      ensureTasksWatch(data?.settings?.obsidian);
      const vaultPath = data?.settings?.obsidian?.vaultPath;
      if (vaultPath && canUseVault(vaultPath)) {
        plannerMarkdown.ensureWatching(vaultPath, (payload) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('control:plannerFileChanged', payload);
          }
        });
      } else {
        plannerMarkdown.stopWatching();
      }
    } catch {
      // A folder may have moved or become unreadable. The independent data save succeeded.
      obsidianManager.stopWatching();
      plannerMarkdown.stopWatching();
    }
    googleSync.onLocalDataSaved();
    autoExec.onLocalDataSaved();
    publishWidgetState();
  };

  validatedHandle('control:saveData', (data) => {
    if (!localStore.save(data)) return false;
    onDataSaved(data);
    return true;
  });
  validatedSyncHandle('control:spazioSave', change => {
    if (!localStore.saveDurably(change)) return false;
    // The committed write remains acknowledged even if a secondary integration fails.
    setImmediate(() => {
      try { onDataSaved(localStore.get()); }
      catch (error) { console.warn('Could not publish the Spazio change:', error); }
    });
    return true;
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
    // Never let a renderer sync race the first-launch helper decision: that
    // would produce an unexplained hosts password prompt before the offer.
    await helperSetupPromise;
    return await sessionBlocking.sync(request);
  });

  validatedHandle('control:stopSessionBlocking', async () => {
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

  validatedHandle('control:searchInstalledApps', async (query: string) => {
    return await appBlocker.searchInstalledApps(query);
  });

  validatedHandle('control:updateTraySession', async (info: TraySessionInfo) => {
    updateTrayMenu(info);
    // Session ticks are the freshest signal for the live-timer widget.
    publishWidgetState();
    return { success: true } as const;
  });

  validatedHandle('control:updateTray', async (text: string, title?: string, tooltip?: string) => {
    if (tray) {
      try {
        const titleToSet = text ? (text.startsWith(' ') ? text : ` ${text}`) : '';
        if (titleToSet !== lastTitle) {
          lastTitle = titleToSet;
          if (IS_MAC) {
            try {
              tray.setTitle(titleToSet, { fontType: 'monospacedDigit' });
            } catch {}
          }
        }
        if (tooltip && tooltip !== lastTooltip) {
          lastTooltip = tooltip;
          tray.setToolTip(tooltip);
        }
      } catch {}
    }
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

  validatedHandle('control:setMinimalWindow', async (isMinimal: boolean) => {
    if (mainWindow) {
      if (isMinimal) {
        mainWindow.setSize(540, 480, true);
      } else {
        mainWindow.setSize(1060, 740, true);
      }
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

  validatedHandle('control:syncToGoogleCalendar', async (blocks: ScheduleBlock[], config: GoogleCalendarConfig) => {
    return await calendarManager.syncToGoogleCalendar(blocks, config);
  });

  validatedHandle('control:exportToIcs', async (blocks: ScheduleBlock[]) => {
    return await calendarManager.exportToIcs(blocks);
  });

  validatedHandle('control:selectDirectory', async () => {
    return await obsidianManager.selectDirectory(mainWindow);
  });

  validatedHandle(
    'control:syncToObsidian',
    async (tasks: TaskItem[], modes: StudyMode[], config: ObsidianConfig) => {
      const result = await obsidianManager.syncTasks(tasks, modes, config);
      ensureTasksWatch(config);
      return result;
    }
  );

  validatedHandle('control:tasksMdRead', async (config: ObsidianConfig) => {
    ensureTasksWatch(config);
    return await obsidianManager.readTasks(config);
  });

  validatedHandle(
    'control:syncNotesToObsidian',
    async (notes: Note[], folders: NoteFolder[], config: ObsidianConfig) => {
      return await obsidianManager.syncNotes(
        notes, folders,
        config
      );
    }
  );

  validatedHandle('control:openPath', async (targetPath: string) => {
    return await obsidianManager.openPath(targetPath);
  });

  validatedHandle('control:setLaunchAtLogin', async (enabled: boolean) => {
    setupLaunchAtLogin(enabled);
    return true;
  });

  validatedHandle('control:openSelfControl', async (blocklist: string[], minutes: number) => {
    sessionBlocking.invalidate();
    return await blocker.startSelfControl(blocklist, minutes);
  });

  // ── Markdown Day Planner (Obsidian is the source of truth) ────────────────
  const ensurePlannerWatch = (vaultPath: string) => {
    plannerMarkdown.ensureWatching(vaultPath, (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('control:plannerFileChanged', payload);
      }
    });
  };

  validatedHandle('control:plannerMdStatus', async (vaultPath: string) => {
    if (vaultPath) ensurePlannerWatch(vaultPath);
    return plannerMarkdown.getStatus(vaultPath);
  });

  validatedHandle('control:plannerMdListTemplates', async (vaultPath: string) => {
    if (!vaultPath) return [];
    ensurePlannerWatch(vaultPath);
    return plannerMarkdown.listTemplates(vaultPath);
  });

  validatedHandle('control:plannerMdReadDay', async (vaultPath: string, date: string) => {
    if (!vaultPath) return null;
    ensurePlannerWatch(vaultPath);
    return plannerMarkdown.readDay(vaultPath, date);
  });

  validatedHandle(
    'control:plannerMdApplyTemplate',
    async (vaultPath: string, templateName: string, date: string, variables: Record<string, string>) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      ensurePlannerWatch(vaultPath);
      return plannerMarkdown.applyTemplate(vaultPath, templateName, date, variables || {});
    }
  );

  validatedHandle(
    'control:plannerMdCreateTemplate',
    async (vaultPath: string, name: string, content: string) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      ensurePlannerWatch(vaultPath);
      return plannerMarkdown.createTemplate(vaultPath, name, content);
    }
  );

  validatedHandle(
    'control:plannerMdSaveDayAsTemplate',
    async (vaultPath: string, date: string, name: string) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      ensurePlannerWatch(vaultPath);
      return plannerMarkdown.saveDayAsTemplate(vaultPath, date, name);
    }
  );

  validatedHandle(
    'control:plannerMdDuplicateTemplate',
    async (vaultPath: string, name: string, newName: string) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      ensurePlannerWatch(vaultPath);
      return plannerMarkdown.duplicateTemplate(vaultPath, name, newName);
    }
  );

  validatedHandle('control:plannerMdDeleteTemplate', async (vaultPath: string, name: string) => {
    if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
    ensurePlannerWatch(vaultPath);
    return plannerMarkdown.deleteTemplate(vaultPath, name);
  });

  validatedHandle(
    'control:plannerMdWriteTemplate',
    async (vaultPath: string, name: string, content: string) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      ensurePlannerWatch(vaultPath);
      return plannerMarkdown.writeTemplate(vaultPath, name, content);
    }
  );

  validatedHandle(
    'control:plannerMdToggleTask',
    async (vaultPath: string, date: string, taskIndex: number, completed: boolean) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      return plannerMarkdown.toggleTask(vaultPath, date, taskIndex, completed);
    }
  );

  validatedHandle(
    'control:plannerMdUpdateTaskTitle',
    async (vaultPath: string, date: string, taskIndex: number, title: string) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      return plannerMarkdown.updateTaskTitle(vaultPath, date, taskIndex, title);
    }
  );

  validatedHandle('control:plannerMdOpenFile', async (filePath: string) => {
    return await obsidianManager.openPath(filePath);
  });

  validatedHandle('control:plannerMdReadTemplate', async (vaultPath: string, templateName: string) => {
    if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
    ensurePlannerWatch(vaultPath);
    return plannerMarkdown.readTemplate(vaultPath, templateName);
  });

  validatedHandle(
    'control:plannerMdUpdateDaySchedule',
    async (vaultPath: string, date: string, sectionBody: string) => {
      if (!vaultPath) return { success: false, error: 'No Obsidian vault selected.' };
      ensurePlannerWatch(vaultPath);
      return plannerMarkdown.updateDaySchedule(vaultPath, date, sectionBody);
    }
  );

  validatedHandle('control:minimizeToTray', async () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
    }
    return { success: true } as const;
  });

  validatedHandle('control:activitySetEnabled', async (enabled: boolean) => {
    try {
      if (enabled) activityTracker.start();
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

  validatedHandle('control:requestQuit', async () => {
    const isActive = currentTrayInfo && currentTrayInfo.isActive;
    if (isActive && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
      mainWindow.webContents.send('control:triggerLeaveModal');
    } else {
      isQuitting = true;
      await sessionBlocking.stopAll();
      app.exit(0);
    }
    return { success: true } as const;
  });

  validatedHandle('control:confirmQuit', async () => {
    isQuitting = true;
    await sessionBlocking.stopAll();
    app.exit(0);
    return { success: true } as const;
  });
}

// Allow audio cues and alarms to play without strict Chromium autoplay restrictions
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Windows notifications/grouping and taskbar identity.
if (IS_WINDOWS) {
  app.setAppUserModelId('com.control.studyapp');
}

// Auto-updates: the packaged app checks the GitHub Releases feed for a newer
// build. Runs only in the packaged app (dev builds should never self-update).
function setupAutoUpdater() {
  if (!app.isPackaged) return;
  // Portable builds are not installed, so NSIS-style updates do not apply.
  if (IS_WINDOWS && process.env.PORTABLE_EXECUTABLE_DIR) return;
  try {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('update-downloaded', () => {
      if (Notification.isSupported()) {
        new Notification({
          title: 'Control update ready',
          body: 'A new version is installed and will apply when you quit Control.',
        }).show();
      }
    });
    autoUpdater.checkForUpdatesAndNotify().catch((err: unknown) => {
      console.warn('Auto-update check failed:', err);
    });
  } catch (err) {
    console.warn('Auto-updater setup failed:', err);
  }
}

// System-wide control API: control://control?mode=<mode id or name>&task=<text>
// (pre-rename control://focus?… links are still accepted).
// Shortcuts.app can open URLs, so personal automations come free.
// The single-instance lock lives in the fast bootstrap (`main.ts`), before this
// heavy module is imported. Register for events it queued for us.
onSecondInstance((argv) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  }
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
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  }
  notifyPurposeSessionIfPresent();
}

// App lifecycle
app.whenReady().then(() => {
  applyAppDockIcon();
  watchSystemAppearanceForDockIcon();
  captureTarget = resolveCaptureTarget();
  const quickNoteAccelerator = registerQuickNoteShortcut(openCapture);
  if (quickNoteAccelerator) {
    console.log(`Quick-note shortcut registered: ${quickNoteAccelerator}`);
  } else {
    console.warn('Quick-note global shortcut unavailable (already taken). Tray item still works.');
  }
  if (app.isPackaged) {
    try {
      if (!app.isDefaultProtocolClient('control')) {
        app.setAsDefaultProtocolClient('control');
      }
    } catch (err) {
      console.warn('Unable to register control:// protocol:', err);
    }
  }

  // Decide the one-time helper offer before the renderer can request any
  // blocking. Both startup reconciliation and renderer sync await this so a
  // normal hosts password dialog can never appear before the helper offer.
  const startupData = localStore.get();
  const helperPromptEligible =
    IS_MAC &&
    shouldOfferHelperInstall({
      helperInstalled: blocker.getStatus().helperInstalled === true,
      promptState: readHelperPromptState(),
      blockingEnabled: startupData.settings.blockingEnabled !== false,
      hasRules: hasBlockingRules(startupData),
      setupCompleted: startupData.settings.setupCompleted !== false,
      isPackaged: app.isPackaged,
      envDisabled: process.env.CONTROL_DISABLE_HELPER_PROMPT === '1',
    });
  let resolveHelperSetup: () => void = () => undefined;
  if (helperPromptEligible) {
    helperSetupPromise = new Promise<void>((resolve) => {
      resolveHelperSetup = resolve;
    });
  }

  // Windows app search gets real icons through Electron's shell integration.
  if (IS_WINDOWS) {
    appBlocker.setIconProvider(async (appPath) => {
      const icon = await app.getFileIcon(appPath, { size: 'normal' });
      return icon.isEmpty() ? '' : icon.toDataURL();
    });
  }

  setupIpc();
  createMainWindow();
  spazioBridge.start();
  createApplicationMenu();
  createTray();

  // Cold-start control:// link (Windows/Linux pass it as an argv entry).
  const launchUrl = process.argv.find((arg) => /^control:\/\//i.test(arg));
  if (launchUrl) {
    setTimeout(() => handleControlUrl(launchUrl), 300);
  }

  if (helperPromptEligible) {
    const runOffer = () => {
      void offerPasswordlessHelperSetup()
        .catch((err) => console.warn('Passwordless helper setup failed:', err))
        .finally(() => resolveHelperSetup());
    };
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.once('ready-to-show', () => {
        setTimeout(runOffer, 700);
      });
    } else {
      setTimeout(runOffer, 700);
    }
  }

  startPurposeRequestWatcher();
  startCompanionRequestWatcher();
  setupAutoUpdater();
  googleSync.start();
  autoExec.start();
  // Publish widget state immediately and keep it fresh for the native widgets.
  if (IS_MAC) {
    publishWidgetState();
    widgetStatePoller = setInterval(publishWidgetState, 15000);
  }

  const appData = localStore.get();
  const settings = appData.settings;
  if (settings.launchAtLogin) {
    setupLaunchAtLogin(true);
  }

  // Blocking is main-process authoritative. Resume a persisted session (or
  // clean up a stale hosts section left by a crash) before the renderer loads.
  // Wait for the one-time helper decision so this never triggers a second
  // password prompt before the user has answered the setup offer.
  void (async () => {
    await helperSetupPromise;
    try {
      const result = await sessionBlocking.reconcileAtStartup(appData.activeSession, settings);
      if (result.error) console.warn('Session blocking reconciliation:', result.error);
    } catch (err) {
      console.warn('Session blocking reconciliation failed:', err);
    }
  })();

  // Start watching the vault's Control folder for two-way Markdown sync
  const vaultPath = settings.obsidian?.vaultPath;
  if (vaultPath && canUseVault(vaultPath)) {
    plannerMarkdown.ensureWatching(vaultPath, (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('control:plannerFileChanged', payload);
      }
    });
  }
  if (settings.obsidian?.enabled && vaultPath && canUseVault(vaultPath)) {
    obsidianManager.ensureWatching(settings.obsidian, () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('control:tasksFileChanged');
      }
    });
  }

  // Distraction autopsy: log apps terminated while blocking is active.
  appBlocker.setKillListener((appName) => {
    sendToRenderer('control:distractionBlocked', { t: Date.now(), kind: 'app', name: appName });
  });
  // The renderer starts automatic time tracking once it is ready to receive samples.
  activityTracker.setListener((point) => {
    sendToRenderer('control:activitySample', point);
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    } else {
      mainWindow?.show();
    }
  });
});

app.on('before-quit', (e) => {
  if (isQuitting) {
    spazioBridge.stop();
    try { googleSync.stop(); } catch { /* ignore */ }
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

  const isActive = currentTrayInfo && currentTrayInfo.isActive;
  if (isActive && mainWindow && !mainWindow.isDestroyed()) {
    e.preventDefault();
    mainWindow.show();
    mainWindow.focus();
    mainWindow.webContents.send('control:triggerLeaveModal');
    return;
  }

  e.preventDefault();
  isQuitting = true;
  void (async () => {
    try { await sessionBlocking.stopAll(); } catch { /* ignore */ }
    try { localStore.flushSync(); } catch { /* ignore */ }
    app.quit();
  })();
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
