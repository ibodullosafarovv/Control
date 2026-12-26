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
  try {
    for (let i = 0; i < 120 && child.exitCode === null; i++) {
      if (fs.existsSync(path.join(profile, 'window-state.json'))) break;
      await delay(500);
    }
    assert(fs.existsSync(path.join(profile, 'window-state.json')), 'Portable app did not show its window');
    browser = await chromium.connectOverCDP(endpoint);
    const page = browser.contexts()[0].pages()[0];
    await page.waitForSelector('#root > *');
    assert.equal(await page.evaluate(() => window.controlAPI.platform), 'win32');
    assert.equal(await page.evaluate(() => window.controlAPI.isPortable), true);
    assert.equal(await page.evaluate(async () => (await window.controlAPI.getSoftwareUpdateStatus()).phase), 'unavailable');
    await page.evaluate(() => { void window.controlAPI.requestQuit(); });
    const [code] = await exited;
    assert.equal(code, 0);
    assert(fs.existsSync(path.join(profile, 'data.json')));
    console.log('Portable Control launched, loaded its workspace and quit cleanly.');
  } finally {
    await browser?.close();
    if (child.exitCode === null) child.kill();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

testPortable().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
