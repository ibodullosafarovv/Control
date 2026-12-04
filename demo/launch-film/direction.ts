import { flushSync } from 'react-dom';
import {
  fps, appWidth, scenes, priorities, captures,
  drags, beats, focusStart, focusEnd, focusClock, camera, note, quickNote,
  typingFrames, workMinutes,
} from './timeline.mjs';
import { openingTime, sessionTime, tickClock, setTime } from './clock';
import { inspection } from './workspace';

type Point = { x: number; y: number };
type Ease = (phase: number) => number;
type Target = string | (() => Element);
const at = (seconds: number) => Math.round(seconds * fps);
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
// Ease velocity in and out, then cruise between targets. The longest Planner
// moves get more travel time, so the cursor does not surge at mid-path.
function plannerEase(phase: number): number {
  const shoulder = .23;
  if (phase > 1 - shoulder) return 1 - plannerEase(1 - phase);
  if (phase >= shoulder) return (phase - shoulder / 2) / (1 - shoulder);
  const acceleration = phase - shoulder * Math.sin(Math.PI * phase / shoulder) / Math.PI;
  return acceleration / (2 * (1 - shoulder));
}
const ramp = (t: number, a: number, b: number) => smooth(clamp((t - a) / (b - a)));
const geometry = document.querySelector<HTMLDivElement>('#camera')!;
const stage = document.querySelector<HTMLDivElement>('#stage')!;
const props = document.querySelector<HTMLDivElement>('#props')!;
const caption = document.querySelector<HTMLDivElement>('#caption')!;
const light = document.querySelector<HTMLDivElement>('#light')!;
const cursor = document.querySelector<HTMLDivElement>('#cursor')!;
const endCard = document.querySelector<HTMLDivElement>('#end')!;
const root = document.querySelector<HTMLDivElement>('#app')!;

export function element<T extends Element = HTMLElement>(selector: string, scope: ParentNode = root): T {
  const match = scope.querySelector<T>(selector);
  if (!match) throw new Error(`Missing film target: ${selector}`);
  return match;
}

function textMatch(text: string, selector = 'button') {
  const match = [...root.querySelectorAll<HTMLElement>(selector)].find(item => item.textContent?.trim() === text);
  if (!match) throw new Error(`Missing film label: ${text}`);
  return match;
}

const nav = (label: string) => `.control-nav button[aria-label="${label}"]`;
const get = (target: Target) => typeof target === 'string' ? element(target) : target();
function localRect(target: Element) {
  const cameraRect = geometry.getBoundingClientRect();
  const rect = target.getBoundingClientRect();
  const scale = cameraRect.width / appWidth;
  return { x: (rect.x - cameraRect.x) / scale, y: (rect.y - cameraRect.y) / scale, width: rect.width / scale, height: rect.height / scale };
}
const center = (target: Target, x = .5, y = .5) => {
  const rect = localRect(get(target));
  return { x: rect.x + rect.width * x, y: rect.y + rect.height * y };
};

const initial: Point = { x: 840, y: 170 };
const clockLabel = document.querySelector<HTMLTimeElement>('#film-clock')!;
let pointer = initial;
let path: { from: Point; to: Point; start: number; end: number; bend: number; ease: Ease } | null = null;
let angle = 0;
let lastClick = -100;
let frame = -1;
let drag: { card: HTMLElement; ghost: HTMLElement; offset: Point; transfer: DataTransfer; grid: HTMLElement } | null = null;
let endingView: HTMLElement | null = null;
let priorScene = '';
let plannerToolsOpen = false;
let lastPlannerHover = -100;
let caretField: HTMLInputElement | HTMLTextAreaElement | null = null;
const events = new Map<number, Array<() => void>>();
const typing: Array<{ start: number; finish: number; text: string; target: string; timings: number[] }> = [];

function on(time: number, action: () => void) {
  const index = at(time);
  events.set(index, [...(events.get(index) ?? []), action]);
}

function move(start: number, end: number, to: () => Point, bend = -.12, ease: Ease = smooth) {
  on(start, () => { path = { from: pointer, to: to(), start: at(start), end: at(end), bend, ease }; });
}

function pointerAt(index: number) {
  if (!path) return;
  const phase = clamp((index - path.start) / (path.end - path.start));
  const t = path.ease(phase);
  const { from, to, bend } = path;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const curve = 3 * (1 - t) * t * ((1 - t) + .32 * t) * bend;
  pointer = { x: mix(from.x, to.x, t) - dy * curve, y: mix(from.y, to.y, t) + dx * curve };
  angle = Math.sin(phase * Math.PI) * Math.min(11, Math.hypot(dx, dy) / 45) * (dy > 20 ? 1 : -.45);
}

function click(target: Target) {
  const item = get(target) as HTMLElement;
  if (item.matches('input, textarea, select')) item.focus({ preventScroll: true });
  item.click();
  lastClick = frame;
}

function pointAndClick(moveStart: number, clickTime: number, target: Target, bend?: number) {
  move(moveStart, clickTime - .09, () => center(target), bend);
  on(clickTime, () => { click(target); });
}

function fieldValue(target: string, value: string) {
  const field = element<HTMLInputElement | HTMLTextAreaElement>(target);
  const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

function key(target: string, key: string, metaKey = false) {
  element(target).dispatchEvent(new KeyboardEvent('keydown', { key, metaKey, bubbles: true, cancelable: true }));
}

function typeText(start: number, end: number, target: string, text: string) {
  typing.push({ start: at(start), finish: at(end), text, target, timings: typingFrames(start, end, text) });
}

function backlogCard(task: number) {
  return [...root.querySelectorAll<HTMLElement>('[draggable="true"]')].find(item => item.textContent?.includes(priorities[task]))
    ?? (() => { throw new Error(`Missing backlog task: ${priorities[task]}`); })();
}

function hourSlot(hour: number) {
  const label = `${hour % 12 || 12} ${hour >= 12 ? 'PM' : 'AM'}`;
  const rowLabel = [...root.querySelectorAll<HTMLElement>('div')].find(item => item.childElementCount === 0
    && item.textContent?.replace(':00', '').replace(/\s+/g, ' ').trim() === label
    && item.classList.contains('text-right'));
  if (!rowLabel?.nextElementSibling) throw new Error(`Missing hour label: ${label}`);
  return rowLabel.nextElementSibling;
}

function dragEvent(target: HTMLElement, name: string, transfer: DataTransfer) {
  const rect = geometry.getBoundingClientRect();
  const scale = rect.width / appWidth;
  const hourZero = hourSlot(0).getBoundingClientRect().top;
  // Planner converts the pointer's vertical offset to minutes using layout
  // pixels. Camera and preview zoom only affect the projected pointer.
  target.dispatchEvent(new DragEvent(name, {
    bubbles: true, cancelable: true, dataTransfer: transfer,
    clientX: rect.x + pointer.x * scale, clientY: hourZero + pointer.y - (hourZero - rect.y) / scale,
  }));
}

function updatePlannerHover() {
  const button = root.querySelector<HTMLElement>('#planner-tools-button');
  const sidebar = root.querySelector<HTMLElement>('#planner-sidebar');
  const hovered = [button, sidebar].some(item => {
    if (!item) return false;
    const rect = localRect(item);
    return pointer.x >= rect.x && pointer.x <= rect.x + rect.width
      && pointer.y >= rect.y && pointer.y <= rect.y + rect.height;
  });
  if (hovered) lastPlannerHover = frame;
  const open = frame - lastPlannerHover < at(.15);
  if (open === plannerToolsOpen) return;
  plannerToolsOpen = open;
  flushSync(() => inspection.showPlannerTools(open));
}

function plannerScroll(hour: number) {
  const row = hourSlot(hour).parentElement as HTMLElement;
  let scroll = row.parentElement;
  while (scroll && scroll.scrollHeight <= scroll.clientHeight) scroll = scroll.parentElement;
  if (!scroll) throw new Error('Missing Planner scroll container');
  scroll.scrollTop = row.offsetTop;
}

function progress(now: number, keys: number[][], easing: (t: number) => number) {
  const next = keys.findIndex(([time]) => now < time);
  if (next === 0) return keys[0].slice(1);
  if (next < 0) return keys[keys.length - 1].slice(1);
  const before = keys[next - 1];
  const after = keys[next];
  const t = easing(clamp((now - before[0]) / (after[0] - before[0])));
  return before.slice(1).map((value, index) => mix(value, after[index + 1], t));
}

function simulatedTime(seconds: number) {
  if (seconds < beats.focus) return openingTime;
  if (seconds < focusStart) return openingTime + Math.floor(seconds - beats.focus) * 1000;
  const [remaining] = progress(seconds, focusClock, value => value);
  return sessionTime + Math.floor(workMinutes * 60 - remaining + 1e-8) * 1000;
}

function renderDirection(seconds: number) {
  const [x, y, zoom, destX, destY] = progress(seconds, camera, smooth);
  const tx = destX - x * zoom;
  const ty = Math.max(99, destY - y * zoom);
  geometry.style.transform = `translate(${tx}px,${ty}px) scale(${zoom})`;
  geometry.style.opacity = String(1 - ramp(seconds, 61.15, 61.95));
  const captureRoom = captures.reduce((room, capture) => Math.max(room,
    ramp(seconds, capture.open - .12, capture.open + .25) * (1 - ramp(seconds, capture.save, capture.save + .28))), 0);
  geometry.style.setProperty('--film-timer-offset', `${-110 * captureRoom}px`);
  geometry.style.setProperty('--film-capture-enter', String(captureRoom));
  const late = ramp(seconds, 22.4, 23.3);
  light.style.transform = `translate3d(${mix(-50, 110, late)}px,${mix(0, -60, late)}px,0)`;
  light.style.opacity = String(mix(.84, .68, late));
  const timeText = seconds >= beats.tomorrow ? 'Thu, Dec 3' : seconds >= 22.67 ? '11:45 PM' : '9:15 PM';
  if (clockLabel.textContent !== timeText) clockLabel.textContent = timeText;
  clockLabel.style.opacity = String(1 - ramp(seconds, 61.12, 61.8));

  const scene = scenes.find(candidate => seconds >= candidate.start && seconds < candidate.end)!;
  if (scene.id !== priorScene) {
    caption.textContent = scene.title;
    priorScene = scene.id;
  }
  const enter = scene.start === 0 ? 1 : ramp(seconds, scene.start, scene.start + .4);
  const exit = ramp(seconds, scene.end - .35, scene.end);
  caption.style.opacity = String(enter * (1 - exit));
  caption.style.transform = `translate3d(0,${12 * (1 - enter) - 6 * exit}px,0)`;
  const press = 1 - .13 * Math.sin(Math.PI * clamp((frame - lastClick + 3) / 12));
  const px = tx + pointer.x * zoom;
  const py = ty + pointer.y * zoom;
  cursor.style.transform = `translate3d(${px - 3}px,${py - 2}px,0) rotate(${angle}deg) scale(${press})`;
  cursor.style.opacity = String(1 - ramp(seconds, 61, 61.6));

  const finish = ramp(seconds, 61.75, 62.50);
  const copy = ramp(seconds, 62.03, 62.75);
  endCard.style.visibility = finish ? 'visible' : 'hidden';
  stage.style.setProperty('--end-mark', String(finish));
  stage.style.setProperty('--end-copy', String(copy));
  stage.style.setProperty('--end-lift', `${20 * (1 - copy)}px`);

  if (endingView) {
    if (seconds >= focusEnd + .38) {
      endingView.remove();
      endingView = null;
    } else {
      endingView.style.opacity = String(1 - ramp(seconds, focusEnd + .12, focusEnd + .36));
    }
  }
}

on(0, () => plannerScroll(18));
pointAndClick(5.82, beats.focus, nav('Focus'), .08);
for (const [index, capture] of captures.entries()) {
  on(capture.open, () => inspection.openQuickNote(index));
  move(capture.open + .08, capture.start - .06, () => center(quickNote, .12, .17), .06);
  typeText(capture.start, capture.end, quickNote, capture.text);
  on(capture.save, () => key(quickNote, 'Enter', true));
}
move(24.67, beats.done - .08, () => center(() => textMatch('Mark Done')), .10);
on(beats.done, () => click(() => textMatch('Mark Done')));
pointAndClick(28.36, beats.notes, nav('Notes'));
const firstNote = () => [...root.querySelectorAll('p')].find(item => item.textContent === captures[0].text)
  ?? (() => { throw new Error('Missing captured research note'); })();
pointAndClick(31.73, beats.reviewNote, firstNote);
on(beats.closeNote, () => key(note, 'Escape'));
pointAndClick(35.42, beats.stats, nav('Stats'));
pointAndClick(42.43, beats.tasks, nav('Tasks'));
pointAndClick(48.38, beats.planner, nav('Planner'));
pointAndClick(49.68, beats.week, '[aria-label="Planner view"] button[aria-label="Week"]');
on(beats.week + .04, () => plannerScroll(16));
pointAndClick(51.2, beats.tomorrow, '[role="button"][aria-label="Thursday, December 3"]');
on(beats.tomorrow + .04, () => plannerScroll(8));

for (const beat of drags) {
  const card = () => backlogCard(beat.task);
  move(beat.approach, beat.hover, () => center('#planner-tools-button'), .035, plannerEase);
  move(beat.hover + .035, beat.grab - .05, () => center(card, .34, .49), -.035, plannerEase);
  on(beat.grab, () => {
    const actual = card();
    const rect = localRect(actual);
    const ghost = actual.cloneNode(true) as HTMLElement;
    ghost.classList.add('film-drag');
    ghost.removeAttribute('draggable');
    ghost.style.width = `${rect.width}px`;
    props.append(ghost);
    let grid = hourSlot(beat.hour).parentElement!;
    while (grid && grid.scrollHeight <= grid.clientHeight) grid = grid.parentElement!;
    if (!grid) throw new Error('Missing Planner scroll container');
    const transfer = new DataTransfer();
    drag = { card: actual, ghost, offset: { x: pointer.x - rect.x, y: pointer.y - rect.y }, transfer, grid };
    actual.classList.add('film-drag-source');
    dragEvent(actual, 'dragstart', transfer);
    lastClick = frame;
  });
  move(beat.grab + .035, beat.release - .035, () => center(() => hourSlot(beat.hour), .245, .015), .075, plannerEase);
  on(beat.release, () => {
    if (!drag) throw new Error('Planner dropped without an active drag');
    dragEvent(drag.grid, 'drop', drag.transfer);
    dragEvent(drag.card, 'dragend', drag.transfer);
    drag.card.classList.remove('film-drag-source');
    drag.ghost.remove();
    drag = null;
    lastClick = frame;
  });
  on(beat.confirm, () => {
    const confirm = textMatch('Add 1 Cycle') as HTMLButtonElement;
    confirm.focus({ preventScroll: true });
    if (confirm.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))) {
      confirm.click();
    }
  });
}

export function resetDirection() {
  pointer = initial;
  frame = -1;
  angle = 0;
  path = null;
  lastClick = -100;
  drag = null;
  endingView = null;
  plannerToolsOpen = false;
  lastPlannerHover = -100;
  priorScene = '';
  caretField = null;
  props.replaceChildren();
}

export function drawFrame(index: number) {
  frame = index;
  const seconds = frame / fps;
  setTime(frame * 1000 / fps, simulatedTime(seconds));
  if (frame === at(focusEnd)) {
    const timer = element('.control-workspace').cloneNode(true) as HTMLElement;
    const display = element('.control-display', timer);
    display.textContent = '00:00';
    element<HTMLProgressElement>('progress', timer).value = 1;
    timer.classList.add('film-zero');
    endingView = timer;
    props.append(timer);
  }
  flushSync(tickClock);
  pointerAt(frame);
  if (inspection.state?.tab === 'planner') updatePlannerHover();
  for (const action of events.get(index) ?? []) flushSync(action);
  if (caretField) {
    delete caretField.dataset.filmCaret;
    caretField = null;
  }
  for (const line of typing) {
    if (index < line.start || index > line.finish) continue;
    const field = element<HTMLInputElement | HTMLTextAreaElement>(line.target);
    if (index === line.start && document.activeElement !== field) field.focus({ preventScroll: true });
    const chars = line.timings.filter(time => time <= index).length;
    if (line.timings.includes(index)) {
      flushSync(() => fieldValue(line.target, line.text.slice(0, chars)));
      field.setSelectionRange(field.value.length, field.value.length);
    }
    caretField = field;
    field.dataset.filmCaret = '';
  }

  const tasksScroll = root.querySelector<HTMLElement>('[data-section="tasks"] .control-scroll-inset');
  if (tasksScroll) {
    const travel = ramp(seconds, 44.7, 46.8) - ramp(seconds, 47.22, 48.22);
    tasksScroll.scrollTop = (tasksScroll.scrollHeight - tasksScroll.clientHeight) * travel;
  }
  if (drag) {
    drag.ghost.style.left = `${pointer.x - drag.offset.x}px`;
    drag.ghost.style.top = `${pointer.y - drag.offset.y}px`;
    const grid = localRect(drag.grid);
    const sidebar = root.querySelector('#planner-sidebar');
    const sidebarRect = sidebar ? localRect(sidebar) : null;
    // Cover calendar and floating drag art under the opaque Tools panel.
    const ghostLeft = pointer.x - drag.offset.x;
    const overlap = sidebarRect && pointer.x > sidebarRect.x + sidebarRect.width
      ? Math.max(0, sidebarRect.x + sidebarRect.width - ghostLeft) : 0;
    drag.ghost.style.clipPath = overlap ? `inset(-30px -30px -30px ${overlap}px)` : '';
    const gridStart = sidebarRect ? Math.max(grid.x, sidebarRect.x + sidebarRect.width) : grid.x;
    if (pointer.x > gridStart && pointer.y > grid.y) {
      const { grid: target, transfer } = drag;
      flushSync(() => dragEvent(target, 'dragover', transfer));
    }
  }
  renderDirection(seconds);
}
