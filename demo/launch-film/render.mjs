import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { duration, fps, scenes, focusClock, focusNote, beats, drags, note, composer, digits, quickNote } from './timeline.mjs';
import { soundtrack } from './soundtrack.mjs';
import { checkStory, checkTimeline, checkVideo } from './verify.mjs';
import { checkFlicker } from './check-flicker.mjs';
import { filmOutput } from './output.mjs';

checkTimeline();

const exportsDir = filmOutput;
const chromePath = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const mode = process.argv[2] ?? 'inspect';
if (!['inspect', 'draft', 'final'].includes(mode)) throw new Error('Usage: node render.mjs inspect|draft|final');
const isFinal = mode === 'final';
const segment = isFinal && process.argv[3] ? scenes.find(scene => scene.id === process.argv[3]) : undefined;
if (isFinal && process.argv[3] && !segment) throw new Error(`Unknown scene: ${process.argv[3]}`);
const width = isFinal ? 3840 : 1280;
const height = width * 9 / 16;
async function browser() {
  const profile = await mkdtemp(join(tmpdir(), 'control-film-chromium-'));
  const chrome = spawn(chromePath, [
    '--headless', '--remote-debugging-pipe', '--no-first-run', '--disable-extensions',
    // Capture completed software-composited frames. GPU tile eviction could
    // leave the app surface partially blank for one captured frame.
    '--disable-gpu', '--disable-gpu-compositing', '--disable-threaded-scrolling',
    '--run-all-compositor-stages-before-draw',
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--force-color-profile=srgb',
    '--allow-file-access-from-files', '--host-resolver-rules=MAP * ~NOTFOUND',
    `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

  let id = 0;
  const pending = new Map();
  const errors = new Map();
  let exited = false;
  function receive(stream, callback) {
    let remainder = '';
    stream.setEncoding('utf8');
    stream.on('data', chunk => {
      const messages = (remainder + chunk).split('\0');
      remainder = messages.pop();
      for (const message of messages) callback(JSON.parse(message));
    });
  }
  receive(chrome.stdio[4], message => {
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails;
      errors.set(message.sessionId, details.exception?.description ?? details.text);
    }
    if (!message.id) return;
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  });
  function failed(error) {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }
  chrome.on('error', failed);
  chrome.on('exit', (code, signal) => { exited = true; failed(new Error(`Chromium exited: ${code ?? signal}`)); });

  function command(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const message = { id: ++id, method, params, sessionId };
      pending.set(message.id, { resolve, reject });
      chrome.stdio[3].write(`${JSON.stringify(message)}\0`, error => { if (error) reject(error); });
    });
  }

  return {
    command, errors,
    async close() {
      if (!exited) {
        const closed = once(chrome, 'close');
        chrome.kill();
        await closed.catch(() => {});
      }
      await rm(profile, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

async function page(browser, standalone = false) {
  const { command, errors } = browser;
  const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => command(method, params, sessionId);
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result.value;
  }
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1600, height: 900, deviceScaleFactor: width / 1600, mobile: false,
  });
  await send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Tashkent' });
  await send('Emulation.setLocaleOverride', { locale: 'en-US' });
  const url = pathToFileURL(standalone
    ? join(exportsDir, 'Control-Launch-Preview.html')
    : join(process.env.FILM_BUNDLE_DIR ?? join(exportsDir, 'preview'), 'index.html'));
  await send('Page.navigate', { url: standalone ? `${url.href}#planner` : `${url.href}?render` });
  for (let tryCount = 0; tryCount < 100; tryCount++) {
    if (await evaluate('typeof window.controlFilm !== "undefined"')) break;
    if (errors.has(sessionId)) throw new Error(errors.get(sessionId));
    if (tryCount === 99) throw new Error('The film preview failed to load. Build it first.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await evaluate('window.controlFilm.ready');
  return {
    async seek(index) { return evaluate(`window.controlFilm.seek(${index})`); },
    evaluate,
    async click(selector) {
      const { x, y } = await evaluate(`(() => {
        const { x, y, width, height } = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      })()`);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    },
    async screenshot(format = 'jpeg') {
      const { data } = await send('Page.captureScreenshot', {
        format, ...(format === 'jpeg' ? { quality: 96 } : {}), fromSurface: true, optimizeForSpeed: true,
      });
      return Buffer.from(data, 'base64');
    },
    close: () => command('Target.closeTarget', { targetId }),
  };
}

const encoders = new Set();
function encoder(args) {
  const process = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], {
    stdio: ['pipe', 'ignore', 'inherit'],
  });
  encoders.add(process);
  const done = new Promise((resolve, reject) => {
    process.on('error', reject);
    process.on('close', code => {
      encoders.delete(process);
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg exited with code ${code}`));
    });
  });
  // The writer may still be rasterizing when an encoder reports failure.
  done.catch(() => {});
  process.stdin.on('error', () => {});
  return { process, done };
}

async function rasterize(scene, temp, renderer) {
  const view = await page(renderer);
  const start = scene.start * fps;
  const end = scene.end * fps;
  await view.seek(start);
  const path = join(temp, `${scene.id}.mp4`);
  const { process, done } = encoder([
    '-threads', '2', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', 'pipe:0',
    '-an', '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-c:v', 'libx264', '-preset', isFinal ? 'veryfast' : 'ultrafast', '-threads', '3',
    '-crf', isFinal ? '16' : '19', '-g', String(fps * 2), '-video_track_timescale', '60000', path,
  ]);
  await new Promise(resolve => setImmediate(resolve));
  let still;
  for (let index = start; index < end; index++) {
    let image;
    if (index >= 58 * fps && still) image = still;
    else {
      await view.seek(index);
      image = await view.screenshot();
      if (index >= 58 * fps) still = image;
    }
    if (!process.stdin.write(image)) await Promise.race([once(process.stdin, 'drain'), done]);
    if ((index - start + 1) % 120 === 0) console.log(`${mode} · ${scene.id} · ${index - start + 1}/${end - start}`);
  }
  process.stdin.end();
  await done;
  await view.close();
  console.log(`${mode} · ${scene.id} complete`);
  return path;
}


async function inspect(renderer) {
  const stills = join(exportsDir, 'stills');
  await mkdir(stills, { recursive: true });
  const view = await page(renderer);
  const checkpoints = process.argv.slice(3).length
    ? process.argv.slice(3).map(Number)
    : [2.10, 3.9, 6.2, 12.9, 14.0, 15.02, 16.45, 17.4, 22.5, 25.90, 27.25, 29.90, 30.98, 33.9,
      37.15, 40.51, 41.04, 42.04, 43.08, 43.54, 46.80, 48.38, 50.85, 52.45, 54.3, 58.82];
  for (const time of checkpoints) {
    await view.seek(Math.round(time * fps));
    const screenshot = await view.screenshot('png');
    await writeFile(join(stills, `${String(time.toFixed(2)).padStart(5, '0')}.png`), screenshot);
    console.log(`Inspected ${time.toFixed(2)}s`);
  }
  for (const [time, expected] of [[15.18, false], [16.54, true], [18.18, false], [19.38, true], [23.38, false]]) {
    await view.seek(Math.round(time * fps));
    const open = await view.evaluate('Boolean(document.querySelector("#planner-sidebar"))');
    if (open !== expected) throw new Error(`Planner tools visibility at ${time}s: expected ${expected}, received ${open}`);
  }
  const markerTops = [];
  for (const time of [15.2, 19, 22.5, 23.9]) {
    await view.seek(Math.round(time * fps));
    markerTops.push(await view.evaluate(`document.querySelector('[data-section="planner"] .pointer-events-none.z-30 > [class*="bg-[#ff3b30]"]')
      ?.parentElement.style.top`));
  }
  if (!markerTops[0] || new Set(markerTops).size !== 1) {
    throw new Error(`Planner current-time marker moved: ${markerTops.join(', ')}`);
  }
  for (const [time, selector] of [[5.9, composer], [25.4, digits], [37.6, quickNote], [39.3, null]]) {
    await view.seek(Math.round(time * fps));
    const correct = await view.evaluate(`(() => {
      const field = document.querySelector('[data-film-caret]');
      const selector = ${JSON.stringify(selector)};
      if (selector === null) return field === null;
      return field?.matches(selector) && field === document.activeElement
        && field.selectionStart === field.value.length && field.selectionEnd === field.value.length
        && getComputedStyle(field).caretAnimation === 'manual';
    })()`);
    if (!correct) throw new Error(`Unexpected insertion caret at ${time}s.`);
  }
  const gestures = drags.flatMap(drag => [
    [drag.approach, drag.hover], [drag.hover + .035, drag.grab - .05], [drag.grab + .035, drag.release - .035],
  ]);
  const plannerPeaks = await view.evaluate(`(() => {
    const cursor = document.querySelector('#cursor');
    const frame = time => Math.round(time * ${fps});
    return ${JSON.stringify(gestures)}.map(([start, stop]) => {
      let previous;
      let peak = 0;
      for (let index = frame(start); index <= frame(stop); index++) {
        window.controlFilm.seek(index);
        const point = new DOMMatrix(cursor.style.transform);
        if (previous) peak = Math.max(peak, Math.hypot(point.m41 - previous.m41, point.m42 - previous.m42));
        previous = point;
      }
      return Math.round(peak * ${fps});
    });
  })()`);
  if (Math.max(...plannerPeaks) > 1000) throw new Error(`Planner cursor peak speeds: ${plannerPeaks.join(', ')} px/s.`);
  console.log(`Planner pointer peaks (1600-pixel stage): ${plannerPeaks.join(', ')} pixels per second.`);
  await view.seek(Math.round(beats.strict * fps));
  const strictInFrame = await view.evaluate(`(() => {
    const frame = document.querySelector('#stage').getBoundingClientRect();
    const row = document.querySelector('.focus-strictness').getBoundingClientRect();
    const button = document.querySelector('[role="radio"][aria-label="Strict"]');
    const target = button.getBoundingClientRect();
    const cursor = document.querySelector('#cursor').getBoundingClientRect();
    return row.top > frame.height * .24 && row.bottom < frame.bottom
      && cursor.left >= target.left && cursor.left <= target.right
      && cursor.top >= target.top && cursor.top <= target.bottom
      && button.getAttribute('aria-checked') === 'true';
  })()`);
  if (!strictInFrame) throw new Error('Strict selection or pointer hotspot is outside its shot.');
  for (const [time, remaining] of focusClock) {
    await view.seek(Math.round(time * fps));
    const timer = await view.evaluate(`document.querySelector('${remaining ? '#app' : '#props'} .control-display')?.textContent`);
    const expected = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
    if (timer !== expected) throw new Error(`Countdown at ${time.toFixed(3)}s: expected ${expected}, received ${timer}`);
  }
  const finalSeconds = await view.evaluate(`(() => {
    const values = [];
    for (let frame = Math.round(39.65 * ${fps}); frame <= Math.round(40.40 * ${fps}); frame++) {
      window.controlFilm.seek(frame);
      values.push(Number(document.querySelector('#app .control-display').textContent.slice(-2)));
    }
    return values;
  })()`);
  if (finalSeconds[0] !== 15 || finalSeconds.at(-1) !== 5 ||
      finalSeconds.some((value, i) => i > 0 && value > finalSeconds[i - 1]) ||
      finalSeconds.some((value, i) => i >= 6 && finalSeconds[i - 6] === value)) {
    throw new Error('The timer stopped or reversed during the Mark Done move.');
  }
  await view.seek(Math.round((beats.saveNote + .1) * fps));
  const saved = await view.evaluate(`(() => {
    const { active, notes } = window.controlFilm.inspect();
    return active && !active.isPaused && notes[0]?.content === ${JSON.stringify(focusNote)}
      && !document.querySelector('.film-quick-note');
  })()`);
  if (!saved) throw new Error('Quick Note was not saved while Focus was active.');
  await view.seek(Math.round((beats.reviewNote + .1) * fps));
  const reviewed = await view.evaluate(`document.querySelector(${JSON.stringify(note)})?.value`);
  if (reviewed !== focusNote) throw new Error('Saved note was not displayed after Focus.');
  await view.seek(fps * duration - 1);
  const state = await view.evaluate('window.controlFilm.inspect()');
  await writeFile(join(stills, 'state.json'), JSON.stringify(state, null, 2));
  const checks = await view.evaluate(`({
    stats: [...document.querySelectorAll('.control-metric-value')].slice(0, 2).map(x => x.textContent),
    goal: document.body.innerText.includes('Daily goal met'),
    today: document.querySelector('[data-day="2026-12-02"]')?.getAttribute('aria-label'),
    font: [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family),
    geometry: ['#camera','#stage'].map(s=>document.querySelector(s).getBoundingClientRect().toJSON()),
  })`);
  checkStory(state, checks);
  console.log(JSON.stringify(checks, null, 2));
  await view.close();

  const preview = await page(renderer, true);
  const seeked = await preview.evaluate(`(() => {
    const track = document.querySelector('input[type="range"]');
    if (document.querySelector('#controls select').value !== 'planner' || Number(track.min) !== 900) return false;
    track.value = '1410';
    track.dispatchEvent(new Event('input'));
    const state = window.controlFilm.inspect();
    const plan = Object.values(state.plans)[0];
    if (state.frame !== 1410 || plan?.blocks.map(block => block.startTime).join(',') !== '09:00,10:00,11:00'
      || document.querySelector('#planner-sidebar')) return false;
    track.value = '998';
    track.dispatchEvent(new Event('input'));
    return window.controlFilm.inspect().frame === 998 && document.body.textContent.includes('Tasks Backlog');
  })()`);
  if (!seeked) throw new Error('The standalone Planner scene failed its forward/backward scrub check.');
  await preview.click('#controls button');
  let played = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    if (await preview.evaluate('window.controlFilm.inspect().frame > 1008')) {
      played = true;
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  if (!played) throw new Error('The standalone preview did not advance after Play.');
  await preview.click('#controls button');
  const paused = await preview.evaluate('document.querySelector("#controls button").textContent');
  if (paused !== 'Play') throw new Error('The standalone preview failed to pause.');
  console.log('Standalone preview scene selection, scrubbing, playback and pause passed.');
  await preview.close();
}

async function exportFilm(temp) {
  const audioPath = join(temp, 'score.wav');
  await writeFile(audioPath, await soundtrack());
  let next = 0;
  const paths = [];
  const workerCount = Number(process.env.FILM_WORKERS ?? (isFinal ? 5 : 4));
  if (!Number.isInteger(workerCount) || workerCount < 1 || workerCount > 8) throw new Error('FILM_WORKERS must be between 1 and 8');
  await Promise.all(Array.from({ length: workerCount }, async () => {
    const renderer = await browser();
    try {
      while (next < scenes.length) {
        const index = next++;
        paths[index] = await rasterize(scenes[index], temp, renderer);
      }
    } finally {
      await renderer.close();
    }
  }));
  const list = join(temp, 'concat.txt');
  await writeFile(list, paths.map(path => `file '${path}'\n`).join(''));
  const name = isFinal ? 'Control-Launch-4K60.mp4' : 'Control-Launch-Draft-720p60.mp4';
  const staged = join(temp, name);
  await encoder([
    '-f', 'concat', '-safe', '0', '-i', list, '-i', audioPath,
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k',
    '-movflags', '+faststart', '-video_track_timescale', '60000', staged,
  ]).done;
  checkVideo(staged, width, height, duration);
  await checkFlicker(staged);
  const output = join(exportsDir, name);
  await copyFile(staged, output);
  if (mode === 'draft') {
    const previews = join(exportsDir, 'scenes');
    await mkdir(previews, { recursive: true });
    for (const [index, scene] of scenes.entries()) {
      const name = `${String(index + 1).padStart(2, '0')}-${scene.id}.mp4`;
      await encoder([
        '-i', paths[index], '-ss', String(scene.start), '-i', audioPath,
        '-t', String(scene.end - scene.start), '-map', '0:v:0', '-map', '1:a:0',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', join(previews, name),
      ]).done;
    }
  }
  console.log(output);
}

const temp = await mkdtemp(join(tmpdir(), 'control-film-frames-'));
try {
  await mkdir(exportsDir, { recursive: true });
  if (mode === 'inspect') {
    const renderer = await browser();
    try { await inspect(renderer); }
    finally { await renderer.close(); }
  } else if (segment) {
    const renderer = await browser();
    try {
      const path = await rasterize(segment, temp, renderer);
      const output = join(exportsDir, `${segment.id}-video-only.mp4`);
      await copyFile(path, output);
      console.log(output);
    } finally {
      await renderer.close();
    }
  } else {
    await exportFilm(temp);
  }
} finally {
  for (const process of encoders) process.kill();
  await rm(temp, { recursive: true, force: true });
}
