import { app } from 'electron';
import { HOSTS_FILE } from './platform';
import { HOSTS_HELPER_FLAG, runHostsWriteHelper } from './windowsHosts';
import { dispatchOpenUrl, dispatchSecondInstance } from './appLifecycle';

/**
 * Fast bootstrap.
 *
 * Keep this file tiny: Electron executes it for every launch, including the
 * short-lived elevated hosts helper and duplicate launches. Heavy application
 * modules are imported only after we know this process is the single primary
 * instance, so a burst of launches cannot pile up dozens of fully initialised
 * Control.exe processes.
 */

// The elevated hosts write re-enters this executable with a private flag. It
// must run before Electron initialisation and before the single-instance lock:
// the helper is a short-lived child, not a second app instance.
const hostsHelperIndex = process.argv.indexOf(HOSTS_HELPER_FLAG);
if (hostsHelperIndex >= 0) {
  if (hostsHelperIndex !== (process.defaultApp ? 2 : 1) || process.argv.length !== hostsHelperIndex + 3) process.exit(1);
  const source = process.argv[hostsHelperIndex + 1] || '';
  const dest = process.argv[hostsHelperIndex + 2] || HOSTS_FILE;
  process.exit(runHostsWriteHelper(source, dest));
}

// The lock is unconditional: a second launch (including protocol/URL hand-off
// and a duplicated folder/portable launch) must never initialize a second
// Electron instance. Set CONTROL_ALLOW_MULTIPLE_INSTANCES=1 for deliberate
// multi-instance development.
const singleInstanceOk =
  process.env.CONTROL_ALLOW_MULTIPLE_INSTANCES === '1' || app.requestSingleInstanceLock();

if (!singleInstanceOk) {
  // app.quit() can be deferred before `ready`; exiting immediately keeps a
  // burst of duplicate launches from piling up as idle Control.exe processes.
  app.quit();
  process.exit(0);
}

app.on('second-instance', (_event, argv) => {
  dispatchSecondInstance(argv);
});

app.on('open-url', (event, url) => {
  event.preventDefault();
  dispatchOpenUrl(url);
});

void import('./appMain').catch((err) => {
  console.error('Failed to start Control:', err);
  app.quit();
});
