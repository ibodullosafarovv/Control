const { _electron } = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const ts = require('typescript');

async function measure(size) {
  assert(Number.isSafeInteger(size) && size >= 0 && size <= 5000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'control-bench-'));
  const file = path.join(dir, 'data.json');
  const source = fs.readFileSync('src/desktop/services/defaultData.ts', 'utf8');
  const defaults = {};
  new Function('exports', ts.transpile(source, {module: ts.ModuleKind.CommonJS}))(defaults);
  const data = defaults.INITIAL_APP_DATA;
  Object.assign(data.settings, {setupCompleted: true, launchAtLogin: false, blockingEnabled: false});
  data.sessions = Array.from({length:size}, (_,i) => ({
    id:'study-'+i, modeId:'study', modeName:'Study', modeIcon:'Brain', isChillMode:false,
    startTime:new Date(2020,0,1,10,i*30).toISOString(), endTime:new Date(2020,0,1,10,i*30+25).toISOString(),
    plannedWorkMinutes:25, actualWorkMinutes:25, plannedCycles:1, completedCycles:1,
    status:'completed', countTowardStats:true
  }));
  fs.writeFileSync(file, JSON.stringify(data));
  const packaged = process.env.CONTROL_TEST_EXECUTABLE;
  const launch = () => _electron.launch({
    executablePath: packaged ? path.resolve(packaged) : require('electron'),
    args: [...(packaged ? [] : ['.']), '--user-data-dir=' + path.join(dir, 'chrome')],
    env: { ...process.env, CONTROL_DATA_DIR:dir, CONTROL_UI_TEST_MODE:'1', CONTROL_ALLOW_MULTIPLE_INSTANCES:'1' },
  });
  let app;
  try {
    const start = performance.now();
    app = await launch();
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    const tab = name => page.locator('.control-nav').getByText(name, {exact:true});
    await tab('Tasks').waitFor();
    const startup = performance.now()-start;
    assert.equal(await page.evaluate(() => window.controlAPI?.platform), process.platform);
    await tab('Tasks').click();
    const input = page.getByPlaceholder('Add a task…');
    await input.click();
    await page.waitForTimeout(800);
    const read = () => JSON.parse(fs.readFileSync(file));
    assert.equal(read().sessions.length,size);
    const client = await page.context().newCDPSession(page);
    await client.send('Performance.enable');
    const metrics = async () => Object.fromEntries((await client.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
    const before = await metrics();
    const initial = fs.statSync(file);
    const title = 'Review chapter four and prepare questions';
    const times = [];
    for (const key of title) {
      const t = performance.now();
      await page.keyboard.type(key);
      times.push(performance.now()-t);
    }
    const after = await metrics();
    assert.equal(await input.inputValue(),title);
    const changed = fs.statSync(file).ino !== initial.ino;
    assert(!changed, 'unexpected store replacement during typing');
    await input.press('Enter');
    for(let i=0;i<60 && !read().tasks.some(t=>t.title===title);i++) await page.waitForTimeout(100);
    assert(read().tasks.some(t=>t.title===title));
    await page.getByText(title, {exact:true}).first().waitFor();
    assert.equal(read().sessions.length,size);
    times.sort((a,b)=>a-b);
    if (size <= 100) {
      await tab('Stats').click();
      await page.getByText('Session Archive ('+size+')').waitFor();
      const days = page.locator('[data-day]');
      await days.last().focus();
      await page.keyboard.press('ArrowLeft');
      assert(await days.nth(-8).evaluate(el=>el===document.activeElement));
      if (size) await page.getByLabel('Focus heatmap range').selectOption('2020');
      if (size) assert.equal(await days.count(), 366);
      else assert([365, 366].includes(await days.count()));
    }
    if (packaged) {
      assert.equal(await app.evaluate(({app}) => app.isPackaged), true);
      await app.close();
      app = await launch();
      const reopened = await app.firstWindow();
      await reopened.locator('.control-nav').getByText('Tasks', {exact:true}).click();
      await reopened.getByText(title, {exact:true}).first().waitFor();
      assert.equal(read().tasks.filter(task => task.title === title).length, 1);
      if (process.platform === 'win32') {
        await reopened.locator('.control-nav').getByText('Stats', {exact:true}).click();
        await reopened.keyboard.press('Control+6');
        await reopened.getByText('Launch at Windows login', {exact:true}).waitFor();
        await reopened.evaluate(() => window.controlAPI.minimizeToTray());
        assert(await app.evaluate(({app, BrowserWindow}) => {
          const win = BrowserWindow.getAllWindows()[0];
          if (win.isVisible()) return false;
          app.emit('second-instance', {}, [], '', {});
          return win.isVisible();
        }), 'Second launch should restore the tray window');
      }
    }
    console.log(JSON.stringify({size,startup,keyMedian:times[20],key95:times[38],
      cpuMs:1000*(after.TaskDuration-before.TaskDuration),scriptMs:1000*(after.ScriptDuration-before.ScriptDuration),
      layoutMs:1000*(after.LayoutDuration-before.LayoutDuration),heapMiB:after.JSHeapUsedSize/1048576,
      changed,persisted:true,packaged:!!packaged}));
  } finally {
    await app?.close();
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
  }
}
async function main() {
  const sizes = process.argv.slice(2);
  for (const size of sizes.length ? sizes : [0, 100]) await measure(Number(size));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
