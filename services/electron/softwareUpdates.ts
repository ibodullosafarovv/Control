import { app, autoUpdater as nativeUpdater, net, Notification, powerMonitor } from 'electron';
import { autoUpdater } from 'electron-updater';
import { rmSync } from 'node:fs';
import { feedbackService } from './feedback';
import { validatedHandle } from './validatedIpc';
import { IS_MAC, IS_WINDOWS, IS_WINDOWS_PORTABLE, dataPath } from './platform';
import { atomicText, readText } from './safeFiles';
import { UpdateController } from './updateController';
import type { SoftwareUpdateStatus } from '../../src/desktop/types/softwareUpdates';

const CHECK_INTERVAL = 4 * 60 * 60 * 1000;
const marker = () => dataPath('pending-update-version');

async function download(progress: (percent: number) => void): Promise<void> {
  const onProgress = (info: { percent: number }) => progress(info.percent);
  autoUpdater.on('download-progress', onProgress);
  let disposeNative = () => {};
  try {
    if (!IS_MAC) {
      await autoUpdater.downloadUpdate();
      return;
    }
    // The wrapper's download resolves when it serves the ZIP locally. macOS
    // still needs to extract and verify the app before it can be installed.
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let rejectStaging: (error: Error) => void = () => {};
    const staged = new Promise<void>((resolve, reject) => {
      rejectStaging = reject;
      const ready = () => resolve();
      nativeUpdater.once('update-downloaded', ready);
      nativeUpdater.once('error', reject);
      disposeNative = () => {
        clearTimeout(timeout);
        nativeUpdater.removeListener('update-downloaded', ready);
        nativeUpdater.removeListener('error', reject);
      };
    });
    // Observe a native failure immediately, but keep the operation locked until
    // the transport settles so retries cannot race the previous download.
    void staged.catch(() => {});
    await autoUpdater.downloadUpdate();
    timeout = setTimeout(() => rejectStaging(new Error('macOS did not stage the update in time')), 180_000);
    await staged;
  } finally {
    disposeNative();
    autoUpdater.removeListener('download-progress', onProgress);
  }
}

export function createSoftwareUpdates(
  enabled: boolean,
  changed: (status: SoftwareUpdateStatus) => void,
  restart: () => boolean,
  recoverQuit: () => void,
) {
  let lastNotified: string | undefined;
  const controller = new UpdateController(app.getVersion(), enabled, {
    online: () => net.isOnline(),
    async check() {
      const result = await autoUpdater.checkForUpdates();
      return result?.isUpdateAvailable ? result.updateInfo.version : undefined;
    },
    download,
    changed,
    reportDownload: version => {
      feedbackService.trackUpdateDownload(version);
      if (lastNotified !== version && Notification.isSupported()) {
        lastNotified = version;
        new Notification({ title: 'Control update ready', body: `Version ${version} is ready to install.` }).show();
      }
    },
    logError: error => console.warn('Software update failed:', error),
  });
  validatedHandle('control:updates:status', () => controller.status());
  validatedHandle('control:updates:check', () => {
    void controller.check();
    return { success: true as const };
  });
  validatedHandle('control:updates:restart', () => restart()
    ? { success: true as const }
    : { success: false as const, error: 'Finish your focus session first, and make sure your changes are saved. An update must be ready to install.' });

  if (enabled) {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    const check = () => { void controller.check(); };
    const periodic = setInterval(check, CHECK_INTERVAL);
    const connection = setInterval(() => controller.pollConnection(), 15_000);
    powerMonitor.on('resume', check);
    app.once('will-quit', () => {
      clearInterval(periodic);
      clearInterval(connection);
      powerMonitor.removeListener('resume', check);
    });
    check();
  }

  return {
    beginInstall: (sessionActive: boolean) => controller.beginInstall(sessionActive),
    installOnQuit() {
      const status = controller.status();
      if (status.phase === 'ready' || status.phase === 'installing') {
        try { atomicText(marker(), status.target); } catch (error) {
          console.warn('Could not record pending update:', error);
        }
      }
    },
    restart() {
      autoUpdater.once('error', onInstallError);
      try {
        autoUpdater.quitAndInstall();
      } catch (error) {
        onInstallError(error);
        return false;
      }
      return true;
    },
    installFailed: onInstallError,
    confirmRunningVersion() {
      if (!enabled) return;
      try {
        if (readText(marker(), 128) !== app.getVersion()) return;
        rmSync(marker());
        feedbackService.trackUpdateInstall(app.getVersion());
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Could not confirm installed update:', error);
      }
    },
  };

  function onInstallError(error: unknown) {
    autoUpdater.removeListener('error', onInstallError);
    recoverQuit();
    controller.installFailed(error);
  }
}

export function supportsSoftwareUpdates(isolated: boolean): boolean {
  return app.isPackaged && !isolated && (IS_MAC || (IS_WINDOWS && !IS_WINDOWS_PORTABLE));
}
