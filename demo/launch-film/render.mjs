import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { duration, fps, scenes, focusStart, focusEnd, focusClock, captures, beats, drags, note, quickNote } from './timeline.mjs';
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
  await send('Page.navigate', { url: standalone ? url.href : `${url.href}?render` });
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
    if (index >= 63 * fps && still) image = still;
    else {
      await view.seek(index);
      image = await view.screenshot();
      if (index >= 63 * fps) still = image;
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
    : [2.5, 8.2, 11.1, 12.1, 16.9, 20.8, 23.4, 27.1, 28.7, 31, 34, 39, 44.3, 47.1, 51.1, 53.8, 55.6, 58.75, 60.3, 63.2];
  for (const time of checkpoints) {
    await view.seek(Math.round(time * fps));
    await writeFile(join(stills, `${time.toFixed(2).padStart(5, '0')}.png`), await view.screenshot('png'));
    console.log(`Inspected ${time.toFixed(2)}s`);
  }

  async function read(time, expression) {
    await view.seek(Math.round(time * fps));
    return view.evaluate(expression);
  }

  const marker = `document.querySelector('[data-section="planner"] .pointer-events-none.z-30 > [class*="bg-[#ff3b30]"]')?.parentElement.style.top`;
  const firstMarker = await read(.5, marker);
  if (!firstMarker || firstMarker !== await read(6.8, marker)) throw new Error('The opening Planner marker moved.');

  for (const time of [2.5, beats.focus + .7, beats.notes + .7, beats.stats + .7, beats.tasks + .7, 60.45]) {
    const aligned = await read(time, `(() => {
      const bounds = selector => document.querySelector(selector)?.getBoundingClientRect();
      const header = bounds('.control-header');
      const navigation = bounds('.control-nav');
      const actions = bounds('.control-header-actions');
      const active = bounds('.control-nav [aria-current="page"]');
      const pill = bounds('.control-nav .liquid-segmented__blob');
      const center = rect => rect.left + rect.width / 2;
      return header && navigation && actions && active && pill &&
        Math.abs(center(header) - center(navigation)) < 1 &&
        Math.abs(center(active) - center(pill)) < 2 && navigation.right < actions.left;
    })()`);
    if (!aligned) throw new Error(`Misaligned navigation at ${time}s.`);
  }

  const session = await read(focusStart - 1, 'window.controlFilm.inspect().active');
  const working = await read(focusStart + .1, 'window.controlFilm.inspect().active');
  if (session?.phase !== 'short_break' || working?.phase !== 'work' || working.isPaused) {
    throw new Error('Focus did not start automatically when rest ended.');
  }
  for (const [time, remaining] of focusClock.filter(([, remaining]) => remaining)) {
    const timer = await read(time, "document.querySelector('#app .control-display')?.textContent");
    const expected = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
    if (timer !== expected) throw new Error(`Countdown at ${time.toFixed(3)}s: expected ${expected}, received ${timer}`);
  }
  for (const capture of captures) {
    const caret = await read((capture.start + capture.end) / 2, `(() => {
      const field = document.querySelector(${JSON.stringify(quickNote)});
      return field && field === document.activeElement && field.dataset.filmCaret === ''
        && field.selectionStart === field.value.length && field.selectionEnd === field.value.length
        && getComputedStyle(field).caretAnimation === 'manual';
    })()`);
    if (!caret) throw new Error(`Unexpected insertion caret in "${capture.title}".`);
    const saved = await read(capture.save + .12, `(() => {
      const { active, notes } = window.controlFilm.inspect();
      return active?.phase === 'work' && notes.at(-1)?.content === ${JSON.stringify(capture.text)}
        && !document.querySelector('.film-quick-note');
    })()`);
    if (!saved) throw new Error(`"${capture.title}" was not saved during Focus.`);
  }
  const folders = await read(30.5, `['Research', 'Lecture notes', 'Ideas'].every(name =>
    [...document.querySelectorAll('[title="Collapse"] span')].some(label => {
      const bounds = label.getBoundingClientRect();
      const app = document.querySelector('#app').getBoundingClientRect();
      return label.textContent.trim() === name && bounds.bottom <= Math.min(app.bottom, innerHeight);
    }))`);
  if (!folders) throw new Error('The three Notes folders were not displayed.');
  const reviewed = await read(beats.reviewNote + .1, `document.querySelector(${JSON.stringify(note)})?.value`);
  if (reviewed !== captures[0].text) throw new Error('The captured note was not reopened.');
  const stats = await read(beats.stats + 1, "document.querySelectorAll('.control-metric-value')[1]?.textContent");
  if (!(await read(beats.tasks + 1, "document.querySelectorAll('.task-row-title').length >= 10"))) {
    throw new Error('The populated task queue was not shown.');
  }
  if (!(await read(beats.week + .5, "document.querySelector('[role=radio][aria-label=Week]')?.getAttribute('aria-checked') === 'true'"))) {
    throw new Error('Planner did not switch to Week.');
  }
  for (const drag of drags) {
    const onTop = await read(drag.grab - .1, `(() => {
      const panel = document.querySelector('#planner-sidebar');
      if (!panel || getComputedStyle(panel).backgroundColor !== 'rgb(23, 26, 38)') return false;
      const rect = panel.getBoundingClientRect();
      return [.10, .5, .88].every(y => panel.contains(document.elementFromPoint(rect.right - 12, rect.top + rect.height * y)));
    })()`);
    if (!onTop) throw new Error(`Planner Tools did not cover the calendar during drag ${drag.task + 1}.`);
  }
  if (await read(60.45, "Boolean(document.querySelector('#planner-sidebar'))")) throw new Error('Planner Tools hid the finished plan.');
  const state = await read(duration - 1 / fps, 'window.controlFilm.inspect()');
  checkStory(state, stats);
  await writeFile(join(stills, 'state.json'), JSON.stringify(state, null, 2));
  console.log('Planner stacking, rest-to-focus handoff, carets, note review, stats and next-day saves passed.');
  await view.close();

  const preview = await page(renderer, true);
  const seeked = await preview.evaluate(`(() => {
    const track = document.querySelector('input[type="range"]');
    track.value = '3500';
    track.dispatchEvent(new Event('input'));
    if (window.controlFilm.inspect().frame !== 3500) return false;
    track.value = '120';
    track.dispatchEvent(new Event('input'));
    return window.controlFilm.inspect().frame === 120 && window.controlFilm.inspect().active?.phase === 'short_break';
  })()`);
  if (!seeked) throw new Error('The standalone preview failed its forward/backward scrub check.');
  await preview.close();
}

async function exportFilm(temp) {
  const audioPath = process.env.FILM_AUDIO ?? join(temp, 'score.wav');
  if (!process.env.FILM_AUDIO) await writeFile(audioPath, await soundtrack());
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
