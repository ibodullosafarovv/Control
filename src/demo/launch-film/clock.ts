// Only the isolated film entry installs this clock. No app runtime imports it.
const NativeDate = Date;
const date = (hour: number, minute: number) => new NativeDate(2026, 11, 2, hour, minute).getTime();
export const openingTime = date(21, 15);
export const sessionTime = openingTime + 5000;
export const day = '2026-12-02';
export const tomorrow = '2026-12-03';
let now = openingTime;
let motionTime = 0;
let nextId = 0;
let randomSeed = 5023;
const frames = new Map<number, FrameRequestCallback>();
const timers = new Map<number, { callback: () => void; delay: number; due: number; repeat: boolean }>();

export function installClock() {
  const FilmDate = new Proxy(NativeDate, {
    construct(target, args) { return Reflect.construct(target, args.length ? args : [now]); },
    apply() { return new NativeDate(now).toString(); },
    get(target, key, receiver) { return key === 'now' ? () => now : Reflect.get(target, key, receiver); },
  });
  window.Date = FilmDate;
  Object.defineProperty(performance, 'now', { value: () => motionTime });
  Math.random = () => {
    randomSeed = (Math.imul(1664525, randomSeed) + 1013904223) >>> 0;
    return randomSeed / 4294967296;
  };
  window.requestAnimationFrame = callback => { frames.set(++nextId, callback); return nextId; };
  window.cancelAnimationFrame = id => { frames.delete(id); };
  function schedule(callback: TimerHandler, delay = 0, repeat = false, args: unknown[] = []) {
    if (typeof callback !== 'function') throw new Error('A film timer requires a function');
    // Intervals observe the app clock. One-shot UI feedback uses film time.
    timers.set(++nextId, { callback: () => callback(...args), delay, due: (repeat ? now : motionTime) + delay, repeat });
    return nextId;
  }
  const browser: Window = window;
  browser.setInterval = (callback, delay, ...args) => schedule(callback, delay, true, args);
  browser.setTimeout = (callback, delay, ...args) => schedule(callback, delay, false, args);
  browser.clearInterval = browser.clearTimeout = id => { if (id !== undefined) timers.delete(id); };
}

export function resetClock() {
  timers.clear();
  frames.clear();
  randomSeed = 5023;
  now = openingTime;
  motionTime = 0;
}

export function setTime(frameMs: number, appTime: number) {
  motionTime = frameMs;
  now = appTime;
}

export function tickClock() {
  for (const [id, timer] of [...timers]) {
    const time = timer.repeat ? now : motionTime;
    if (timer.due > time || !timers.has(id)) continue;
    if (timer.repeat) timer.due = time + timer.delay;
    else timers.delete(id);
    timer.callback();
  }
  for (const [id, callback] of [...frames]) {
    if (!frames.delete(id)) continue;
    callback(motionTime);
  }
}
