// The portable EXE launches a child from a temporary directory. Connect to
// that child on the disposable runner instead of attaching to the NSIS stub.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright');
const { version } = require('../../package.json');

async function testPortable() {
  assert(process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true');
  const profile = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'portable-'));
  const executable = path.resolve('release', `Control-${version}-windows-x64-portable.exe`);
  const endpoint = 'http://127.0.0.1:9239';
  const child = spawn(executable, ['--remote-debugging-port=9239', '--user-data-dir=' + path.join(profile, 'chrome')], {
    env: { ...process.env, CONTROL_DATA_DIR: profile, CONTROL_UI_TEST_MODE: '1' },
    stdio: 'inherit',
  });
  const exited = once(child, 'exit');
  let browser;
  let page;
  try {
    for (let i = 0; i < 120 && child.exitCode === null; i++) {
      if (fs.existsSync(path.join(profile, 'window-state.json'))) break;
      await delay(500);
    }
    assert(fs.existsSync(path.join(profile, 'window-state.json')), 'Portable app did not show its window');
    console.log('Portable app showed its window. Waiting for the packaged renderer.');
    browser = await chromium.connectOverCDP(endpoint, { noDefaults: true, timeout: 15000 });
    const context = browser.contexts()[0];
    page = context.pages()[0] || await context.waitForEvent('page', { timeout: 15000 });
    await page.waitForFunction(() => window.controlAPI && document.querySelector('#root > *'), null, { timeout: 15000 });
    const status = await page.evaluate(async () => {
      const updates = await window.controlAPI.getSoftwareUpdateStatus();
      return {
        platform: window.controlAPI.platform,
        portable: window.controlAPI.isPortable,
        updates: updates.phase,
        workspaceLoaded: !!(await window.controlAPI.getData())?.settings,
        ...(updates.message ? { message: updates.message } : {}),
      };
    });
    console.log('Portable renderer loaded', status);
    assert.deepEqual(status, { platform: 'win32', portable: true, updates: 'unavailable', workspaceLoaded: true });
    assert(fs.existsSync(path.join(profile, 'data.json')));
  } finally {
    // The PID we launched belongs to NSIS. Closing only that stub leaves
    // the Electron child holding the Chromium profile open on Windows.
    if (page && !page.isClosed()) {
      await page.evaluate(() => { void window.controlAPI?.requestQuit(); }).catch(() => {});
    }
    await browser?.close().catch(() => {});
    await Promise.race([exited, delay(15000, null, { ref: false })]);
    if (child.exitCode === null) {
      // Leave the runner's temp directory to the runner on launch failure.
      // Trying to delete the locked profile here would mask the first error.
      child.kill();
    } else {
      await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 8 });
    }
  }
  assert.equal(child.exitCode, 0, 'Portable app failed to exit cleanly');
  console.log('Portable Control quit cleanly.');
}

testPortable().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
