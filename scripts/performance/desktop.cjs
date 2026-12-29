const { _electron } = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const ts = require('typescript');

async function checkBusyWorkspace(page, tab, size, title, queued) {
  assert.equal(await page.locator('dt').filter({hasText:'Tasks done'}).locator('+ dd').textContent(), '500');
  const archive = page.getByText('Session Archive ('+size+')', {exact:true});
  const rows = page.getByTitle('Delete session', {exact:true});
  assert.equal(await rows.count(), 0, 'closed archive mounted rows');
  await archive.click();
  if (size) {
    await rows.first().waitFor();
    assert.equal(await rows.count(), Math.min(size, 100));
    await page.locator('details .lucide-camera').first().waitFor();
    if (size > 100) {
      await page.getByRole('button', {name:'Show more sessions'}).click();
      await rows.nth(100).waitFor();
      assert.equal(await rows.count(), Math.min(size, 200));
    }
  } else {
    await page.getByText('No control sessions recorded yet.', {exact:false}).waitFor();
  }
  await archive.click();
  await rows.first().waitFor({state:'detached'});

  await page.keyboard.press('ControlOrMeta+k');
  const search = page.getByPlaceholder('Search commands or tasks…');
  await search.waitFor();
  assert(await search.evaluate(el => el === document.activeElement));
  await search.fill(title);
  await page.getByText('Start: '+title, {exact:true}).waitFor();
  await search.press('Escape');

  await tab('Tasks').click();
  const reviews = page.getByText('Reviews due (1)', {exact:true});
  await reviews.click();
  await page.getByTitle('Grade: Good').waitFor();
  await reviews.click();
  await page.getByTitle('Grade: Good').waitFor({state:'detached'});
  const completed = page.getByText('Completed (500)', {exact:true});
  await completed.waitFor();
  const last = page.getByText('Practice exercise '+(queued+499), {exact:true});
  assert.equal(await last.count(), 0, 'closed completed section mounted rows');
  await completed.click();
  await last.waitFor();
  await completed.click();
  await last.waitFor({state:'detached'});

  const menus = page.locator('.task-row-menu');
  assert.equal(await menus.count(), 0, 'closed task menus mounted controls');
  const options = page.locator('[data-queue-task-id="task-0"] summary');
  await options.click();
  await menus.getByTitle('Edit task', {exact:true}).waitFor();
  assert.equal(await menus.count(), 1);
  await options.click();
  await menus.waitFor({state:'detached'});
}

async function measure(size, queued) {
  const busy = queued > 0;
  assert(Number.isSafeInteger(size) && size >= 0 && size <= 5000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'control-bench-'));
  const file = path.join(dir, 'data.json');
  const source = fs.readFileSync('src/desktop/services/defaultData.ts', 'utf8');
  const defaults = {};
  new Function('exports', ts.transpile(source, {module: ts.ModuleKind.CommonJS}))(defaults);
  const data = defaults.INITIAL_APP_DATA;
  Object.assign(data.settings, {setupCompleted: true, launchAtLogin: false, blockingEnabled: false});
  if (busy) {
    const completedAt = new Date().toISOString();
    data.tasks = Array.from({length:queued+500}, (_,i) => ({
      id:'task-'+i, title:'Practice exercise '+i, completed:i >= queued, order:i,
      completedAt:i >= queued ? completedAt : undefined,
      priority:['high', 'medium', 'low'][i % 3], createdAt:'2020-01-01T10:00:00Z',
    }));
    data.tasks[0].review = {intervalDays:1, dueDay:'2020-01-02', reps:0};
  }
  data.sessions = Array.from({length:size}, (_,i) => ({
    id:'study-'+i, modeId:'study', modeName:'Study', modeIcon:'Brain', isChillMode:false,
    startTime:new Date(2020,0,1,10,i*30).toISOString(), endTime:new Date(2020,0,1,10,i*30+25).toISOString(),
    plannedWorkMinutes:25, actualWorkMinutes:25, plannedCycles:1, completedCycles:1,
    status:'completed', countTowardStats:true
  }));
  // The archive shows newest first. Exercise the lazy catalog on its first page.
  if (busy && size) data.sessions[size > 1 ? 1 : 0].modeIcon = 'Camera';
  if (busy && size > 1) {
    const today = new Date();
    today.setHours(10, 0, 0, 0);
    data.sessions[1].startTime = today.toISOString();
    today.setMinutes(25);
    data.sessions[1].endTime = today.toISOString();
  }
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
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const tab = name => page.locator('.control-nav').getByText(name, {exact:true});
    await tab('Tasks').waitFor();
    const startup = performance.now()-start;
    assert.equal(await page.evaluate(() => window.controlAPI?.platform), process.platform);
    const tasksStart = performance.now();
    await tab('Tasks').click();
    const input = page.getByPlaceholder('Add a task…');
    await input.click();
    const tasksReadyMs = performance.now() - tasksStart;
    if (busy) assert.equal(await page.locator('[data-queue-task-id]').count(), queued);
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
    const current = fs.statSync(file);
    const changed = current.ino !== initial.ino || current.mtimeMs !== initial.mtimeMs;
    assert(!changed, 'unexpected store replacement during typing');
    if (busy) {
      await page.getByRole('button', {name:/Choose task mode/}).click();
      const dialog = page.getByRole('dialog', {name:'Task settings'});
      await dialog.getByText(title, {exact:true}).waitFor();
      await page.keyboard.press('2');
      const modes = dialog.getByRole('group', {name:'Control modes'});
      const study = modes.getByRole('button', {name:/Study/, pressed:true});
      await study.waitFor();
      const rows = await modes.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().top));
      assert(rows.length > 2 && rows.every((top, i) => !i || top > rows[i-1]), 'task modes should be one list');
      await page.keyboard.press('ArrowUp');
      await modes.getByRole('button', {name:/Default/, pressed:true}).waitFor();
      await page.keyboard.press('ArrowDown');
      await study.waitFor();
      await dialog.getByRole('button', {name:'Apply settings'}).click();
      assert.equal(await input.inputValue(), title);
    }
    const submitStart = performance.now();
    await input.press('Enter');
    await page.getByText(title, {exact:true}).first().waitFor();
    const submitMs = performance.now() - submitStart;
    assert.equal(await input.inputValue(), '');
    const deadline = performance.now() + 6000;
    let saved = read();
    while (!saved.tasks.some(t=>t.title===title) && performance.now() < deadline) {
      await delay(50);
      const stat = fs.statSync(file);
      if (stat.ino !== initial.ino || stat.mtimeMs !== initial.mtimeMs) saved = read();
    }
    const persistedMs = performance.now() - submitStart;
    const matches = saved.tasks.filter(t=>t.title===title);
    assert.equal(matches.length, 1);
    if (busy) assert.equal(matches[0].modeId, 'mode-study');
    assert.equal(saved.sessions.length,size);
    times.sort((a,b)=>a-b);
    const percentile = p => times[Math.ceil(times.length * p) - 1];
    let statsMs, plannerMs, zoomCpuMs;
    if (size <= 100 || busy) {
      const statsStart = performance.now();
      await tab('Stats').click();
      await page.waitForFunction(() => document.querySelector('.focus-heatmap-day'));
      statsMs = performance.now() - statsStart;
      await page.getByText('Session Archive ('+size+')').waitFor();
      const days = page.locator('[data-day]');
      await days.last().focus();
      await page.keyboard.press('ArrowLeft');
      assert(await days.nth(-8).evaluate(el=>el===document.activeElement));
      if (size) await page.getByLabel('Focus heatmap range').selectOption('2020');
      if (size) assert.equal(await days.count(), 366);
      else assert([365, 366].includes(await days.count()));
      if (busy) {
        await checkBusyWorkspace(page, tab, size, title, queued);
        const plannerStart = performance.now();
        await tab('Planner').click();
        await page.waitForFunction(() => document.querySelector('[aria-label="Planner view"]'));
        plannerMs = performance.now() - plannerStart;
        if (size > 1) {
          const marker = page.getByTitle('Study · 25m recorded (recorded)').first();
          await marker.waitFor();
          const zoomStart = await metrics();
          for (let i = 0; i < 10; i++) {
            const top = await marker.evaluate(el => el.style.top);
            await marker.dispatchEvent('wheel', {ctrlKey:true, deltaY:i % 2 ? 100 : -100, bubbles:true});
            await page.waitForFunction(previous => document.querySelector('[title="Study · 25m recorded (recorded)"]')?.style.top !== previous, top);
          }
          zoomCpuMs = 1000 * ((await metrics()).TaskDuration - zoomStart.TaskDuration);
        }
      }
    }
    assert.deepEqual(errors, []);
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
    console.log(JSON.stringify({size,queued,startup,tasksReadyMs,keyMedian:percentile(0.5),key95:percentile(0.95),submitMs,persistedMs,statsMs,plannerMs,zoomCpuMs,
      cpuMs:1000*(after.TaskDuration-before.TaskDuration),scriptMs:1000*(after.ScriptDuration-before.ScriptDuration),
      layoutMs:1000*(after.LayoutDuration-before.LayoutDuration),heapMiB:after.JSHeapUsedSize/1048576,
      changed,persisted:true,packaged:!!packaged}));
  } finally {
    await app?.close();
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
  }
}
async function main() {
  const args = process.argv.slice(2);
  const count = args.find(arg => arg.startsWith('--queued='));
  const queued = count ? Number(count.slice('--queued='.length)) : args.includes('--busy') ? 200 : 0;
  assert(Number.isSafeInteger(queued) && queued >= 0 && queued <= 5000);
  const sizes = args.filter(arg => arg !== '--busy' && arg !== count);
  for (const size of sizes.length ? sizes : [0, 100]) await measure(Number(size), queued);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
