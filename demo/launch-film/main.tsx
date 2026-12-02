import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import './film.css';
import icon from '../../assets/AppIcon-Default.png?inline';
import { drawFrame, resetDirection } from './direction';
import { installClock, resetClock } from './clock';
import { Workspace, inspection } from './workspace';
import { duration, fps, width, height, scenes } from './timeline.mjs';
import { decodeEffect, score, sampleRate } from './score.mjs';
import clickAudio from './audio/click.wav?inline';
import dropAudio from './audio/drop.wav?inline';
import completionAudio from './audio/complete.wav?inline';

const nativeRAF = window.requestAnimationFrame.bind(window);
const realTime = performance.now.bind(performance);
const PreviewAudio = window.AudioContext;
const renderMode = new URLSearchParams(location.search).has('render');
const screen = document.querySelector<HTMLDivElement>('#screen')!;
const stage = document.querySelector<HTMLDivElement>('#stage')!;
const controls = document.querySelector<HTMLDivElement>('#controls')!;
document.querySelector<HTMLImageElement>('#end img')!.src = icon;
if (renderMode) document.documentElement.dataset.render = 'true';

// Control's interactive sound service is muted; the score below is the same
// timecoded score used by the encoder.
Object.defineProperty(window, 'AudioContext', { value: undefined });
Object.defineProperty(window, 'webkitAudioContext', { value: undefined });
installClock();

let current = -1;
let root: Root;
function seek(index: number) {
  const target = Math.max(0, Math.min(duration * fps - 1, Math.round(index)));
  if (!root || target < current) {
    if (root) flushSync(() => root.unmount());
    resetClock();
    resetDirection();
    root = createRoot(document.querySelector('#app')!);
    flushSync(() => root.render(<Workspace />));
    current = -1;
  }
  while (current < target) {
    current++;
    try {
      drawFrame(current);
    } catch (error) {
      throw new Error(`Frame ${current} (${(current / fps).toFixed(3)}s): ${String(error)}`, { cause: error });
    }
  }
  return current;
}

function fit() {
  const scale = Math.min(window.innerWidth / width, (window.innerHeight - (renderMode ? 0 : 58)) / height);
  screen.style.width = `${width * scale}px`;
  screen.style.height = `${height * scale}px`;
  stage.style.transform = `scale(${scale})`;
}
window.addEventListener('resize', fit);
fit();

const ready = Promise.all([
  document.fonts.ready, document.querySelector<HTMLImageElement>('#end img')!.decode(),
]).then(() => seek(0));
Object.assign(window, {
  controlFilm: {
    ready, seek,
    inspect: () => ({ ...inspection.state, frame: current, credit: inspection.credit }),
  },
});

if (!renderMode) {
  const play = document.createElement('button');
  play.textContent = 'Play';
  const track = document.createElement('input');
  track.type = 'range';
  track.min = '0';
  track.setAttribute('aria-label', 'Scrub film');
  const time = document.createElement('output');
  const picker = document.createElement('select');
  picker.setAttribute('aria-label', 'Choose scene preview');
  const whole = new Option('Full film', 'all');
  picker.add(whole);
  for (const scene of scenes) picker.add(new Option(scene.title || 'End card', scene.id));
  if (scenes.some(scene => scene.id === location.hash.slice(1))) picker.value = location.hash.slice(1);
  controls.append(play, track, time, picker);
  let inFrame = 0;
  let outFrame = duration * fps;
  let started: number | null = null;
  let startFrame = 0;
  let pendingStart = false;
  let generation = 0;
  let context: AudioContext | undefined;
  let audio: AudioBufferSourceNode | undefined;
  let soundtrack: AudioBuffer | undefined;

  function display() {
    track.value = String(current);
    const seconds = (current - inFrame) / fps;
    const timecode = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    time.value = `${timecode(seconds)} / ${timecode((outFrame - inFrame) / fps)}`;
  }
  function pause() {
    started = null;
    pendingStart = false;
    generation++;
    audio?.stop();
    audio = undefined;
    play.textContent = 'Play';
  }
  function sample() {
    if (started === null) return;
    seek(Math.min(outFrame - 1, startFrame + Math.floor((realTime() - started) * fps / 1000)));
    display();
    if (current === outFrame - 1) pause();
    else nativeRAF(sample);
  }
  async function start() {
    pendingStart = true;
    const request = ++generation;
    if (current >= outFrame - 1) seek(inFrame);
    context ??= new PreviewAudio({ sampleRate });
    if (!soundtrack) {
      const [click, drop, complete] = [clickAudio, dropAudio, completionAudio].map(url =>
        decodeEffect(Uint8Array.from(atob(url.substring(url.indexOf(',') + 1)), char => char.charCodeAt(0))),
      );
      const audioSamples = score({ click, drop, complete });
      soundtrack = context.createBuffer(2, audioSamples[0].length, sampleRate);
      audioSamples.forEach((channel, index) => soundtrack!.copyToChannel(channel, index));
    }
    await context.resume();
    if (request !== generation) return;
    pendingStart = false;
    audio = context.createBufferSource();
    audio.buffer = soundtrack;
    audio.connect(context.destination);
    audio.start(0, current / fps, (outFrame - current) / fps);
    startFrame = current;
    started = realTime();
    play.textContent = 'Pause';
    nativeRAF(sample);
  }
  function select() {
    pause();
    const scene = scenes.find(candidate => candidate.id === picker.value);
    inFrame = (scene?.start ?? 0) * fps;
    outFrame = (scene?.end ?? duration) * fps;
    track.min = String(inFrame);
    track.max = String(outFrame - 1);
    seek(inFrame);
    display();
  }
  picker.onchange = () => { location.hash = picker.value === 'all' ? '' : picker.value; };
  window.addEventListener('hashchange', () => {
    picker.value = scenes.find(scene => scene.id === location.hash.slice(1))?.id ?? 'all';
    select();
  });
  play.onclick = () => { if (started !== null || pendingStart) pause(); else void start().catch(pause); };
  track.oninput = () => { pause(); seek(Number(track.value)); display(); };
  void ready.then(select);
}
