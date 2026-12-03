import { flushSync } from 'react-dom';
import {
  fps, appWidth, scenes, titles, taskBeats,
  drags, beats, focusStart, focusEnd, focusClock, camera, composer, note, quickNote, focusNote, noteTyping,
  typingFrames, priority, digits, taskPicker, cell,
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

const initial: Point = { x: -250, y: 450 };
let pointer = initial;
let path: { from: Point; to: Point; start: number; end: number; bend: number; ease: Ease } | null = null;
let angle = 0;
let lastClick = -100;
let frame = -1;
let popup: HTMLDivElement | null = null;
let drag: { card: HTMLElement; ghost: HTMLElement; offset: Point; transfer: DataTransfer; grid: HTMLElement } | null = null;
let endingView: HTMLElement | null = null;
let priorScene = '';
let tooltip: HTMLElement | null = null;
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
  const field = element<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(target);
  const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
    : field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}

function pressReturn(target: string, command = false) {
  const field = element(target);
  const accepted = field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: command, bubbles: true, cancelable: true }));
  if (accepted && target === composer) field.closest('form')!.requestSubmit();
}

function typeText(start: number, end: number, target: string, text: string) {
  typing.push({ start: at(start), finish: at(end), text, target, timings: typingFrames(start, end, text) });
}

function openSelect(target: string) {
  click(target);
  const select = element<HTMLSelectElement>(target);
  const rect = localRect(select);
  popup = document.createElement('div');
  popup.className = 'film-select';
  popup.setAttribute('role', 'presentation');
  Object.assign(popup.style, { left: `${rect.x - 3}px`, top: `${rect.y + rect.height + 5}px`, minWidth: `${rect.width + 6}px` });
  for (const option of select.options) {
    const row = document.createElement('div');
    row.textContent = option.label;
    row.dataset.value = option.value;
    row.dataset.selected = String(option.selected);
    popup.append(row);
  }
  props.append(popup);
}

function chooseSelect(target: string, value: () => string, openAt: number, chooseAt: number, moveAt: number) {
  pointAndClick(moveAt, openAt, target);
  // Native select menus live outside Chromium's page surface. This in-frame
  // menu uses the actual options and dispatches the select's normal change.
  events.get(at(openAt))!.pop();
  on(openAt, () => openSelect(target));
  const option = () => element(`[data-value="${value()}"]`, popup!);
  move(openAt + .22, chooseAt - .19, () => center(option, .58), .14);
  on(chooseAt, () => {
    fieldValue(target, value());
    popup?.remove();
    popup = null;
    (get(target) as HTMLElement).blur();
    lastClick = frame;
  });
}

function backlogCard(task: number) {
  return [...root.querySelectorAll<HTMLElement>('[draggable="true"]')].find(item => item.textContent?.includes(titles[task]))
    ?? (() => { throw new Error(`Missing backlog task: ${titles[task]}`); })();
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

function frameStrictness(seconds: number) {
  const launcher = root.querySelector<HTMLElement>('.focus-launcher');
  if (!launcher || seconds < 27.68) return;
  const strictness = element('.focus-strictness', launcher);
  const blocking = element('.focus-blocking-rules', launcher);
  const strictScroll = Math.max(0, localRect(strictness).y + launcher.scrollTop - 208);
  const blockingScroll = Math.max(0, localRect(blocking).y + launcher.scrollTop - 350);
  const settle = ramp(seconds, 27.70, 28.52);
  const reveal = ramp(seconds, 29.74, 30.66);
  const returnToTimer = 1 - ramp(seconds, 31.34, 31.98);
  launcher.scrollTop = mix(settle * strictScroll, blockingScroll, reveal) * returnToTimer;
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
  if (seconds >= focusStart) {
    const [remaining] = progress(seconds, focusClock, value => value);
    return sessionTime + Math.floor(900 - remaining + 1e-8) * 1000;
  }
  // The Planner depicts one planning moment. Advance to 9:00 after leaving it.
  return mix(openingTime, sessionTime, ramp(seconds, at(beats.focus) / fps, focusStart));
}

function animatedStats(seconds: number) {
  if (seconds < 49 || seconds > 50.85) return;
  const credit = Math.round(15 * ramp(seconds, 49.30, 50.70));
  if (inspection.credit === credit) return;
  inspection.credit = credit;
  flushSync(inspection.renderStats);
}

function renderDirection(seconds: number) {
  const [x, y, zoom, destX, destY] = progress(seconds, camera, smooth);
  const tx = destX - x * zoom;
  const ty = seconds >= 5 && seconds < 55 ? Math.max(103, destY - y * zoom) : destY - y * zoom;
  geometry.style.transform = `translate(${tx}px,${ty}px) scale(${zoom})`;
  geometry.style.opacity = String(ramp(seconds, 2.54, 3.32) * (1 - ramp(seconds, 56, 57)));
  const captureRoom = ramp(seconds, 34.78, 35.20) * (1 - ramp(seconds, beats.saveNote, 39.22));
  geometry.style.setProperty('--film-timer-offset', `${-90 * captureRoom}px`);
  geometry.style.setProperty('--film-capture-enter', String(ramp(seconds, beats.captureNote, 35.29)));
  light.style.transform = `translate3d(${mix(-120, 135, ramp(seconds, 33, 43))}px,${mix(0, -90, ramp(seconds, 33, 43))}px,0)`;
  light.style.opacity = String(.58 + .32 * ramp(seconds, 36, 42.8));

  const scene = scenes.find(candidate => seconds >= candidate.start && seconds < candidate.end)!;
  if (scene.id !== priorScene) {
    caption.textContent = scene.title;
    caption.dataset.scene = scene.id;
    priorScene = scene.id;
  }
  const intro = scene.start === 0;
  const enter = ramp(seconds, scene.start + (intro ? 1 : .06), scene.start + (intro ? 1.74 : .61));
  const exit = ramp(seconds, scene.end - (intro ? 1.05 : .44), scene.end - .02);
  caption.style.opacity = String(enter * (1 - exit));
  caption.style.transform = `translate3d(0,${18 * (1 - enter) - 9 * exit}px,0)`;
  const press = 1 - .13 * Math.sin(Math.PI * clamp((frame - lastClick + 3) / 12));
  const px = tx + pointer.x * zoom;
  const py = ty + pointer.y * zoom;
  cursor.style.transform = `translate3d(${px - 3}px,${py - 2}px,0) rotate(${angle}deg) scale(${press})`;
  cursor.style.opacity = seconds < 4.35 || seconds >= 55.35 ? '0' : '1';

  const finish = ramp(seconds, 57, 57.80);
  const copy = ramp(seconds, 57.26, 58);
  endCard.style.visibility = finish ? 'visible' : 'hidden';
  stage.style.setProperty('--end-mark', String(finish));
  stage.style.setProperty('--end-copy', String(copy));
  stage.style.setProperty('--end-lift', `${20 * (1 - copy)}px`);

  if (endingView) {
    if (seconds >= 43.42) {
      endingView.remove();
      endingView = null;
    } else {
      endingView.style.opacity = String(1 - ramp(seconds, 43.14, 43.41));
    }
  }
}

for (const [index, beat] of taskBeats.entries()) {
  move(beat.move, beat.click - .08, () => center(composer, .12), .16);
  on(beat.click, () => click(composer));
  typeText(beat.type, beat.submit - .17, composer, titles[index]);
  on(beat.submit, () => { pressReturn(composer); });
}

chooseSelect(priority, () => 'high', beats.priorityOpen, beats.priorityPick, 11.48);
pointAndClick(13.54, beats.planner, () => textMatch('Plan my day'), -.15);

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

move(22.95, beats.focus - .09, () => center(nav('Focus')), .06, plannerEase);
on(beats.focus, () => click(nav('Focus')));
pointAndClick(24.11, beats.durationClick, digits);
typeText(24.95, 25.56, digits, '15');
on(beats.durationCommit, () => pressReturn(digits));
chooseSelect(taskPicker, () => inspection.state!.tasks[0].id, beats.taskOpen, beats.taskPick, 26.03);
pointAndClick(28.64, beats.strict, 'button[role="radio"][aria-label="Strict"]', .15);
pointAndClick(32.02, focusStart, () => textMatch('Start Focus'), -.16);
on(beats.captureNote, () => inspection.openQuickNote());
move(35.21, 35.52, () => center(quickNote, .09, .15), .06);
typeText(noteTyping[0], noteTyping[1], quickNote, focusNote);
on(beats.saveNote, () => pressReturn(quickNote, true));
move(39.25, beats.done - .10, () => center(() => textMatch('Mark Done')), -.13);
on(beats.done, () => click(() => textMatch('Mark Done')));
move(40.45, 41.22, () => ({ x: 1075, y: 542 }), .16);
pointAndClick(43.16, beats.notes, nav('Notes'), .15);
pointAndClick(44.24, beats.reviewNote, () => textMatch(focusNote, 'p'), -.10);
move(45.36, 46.03, () => ({ x: 972, y: 481 }), .12);
on(beats.closeNote, () => element(note).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
pointAndClick(48.15, beats.stats, nav('Stats'), .11);
move(51.74, 52.22, () => center(cell), .18);
on(52.36, () => {
  const target = element(cell);
  const rect = localRect(target);
  tooltip = document.createElement('div');
  tooltip.className = 'film-tooltip';
  tooltip.textContent = target.getAttribute('title');
  Object.assign(tooltip.style, { left: `${rect.x + rect.width / 2}px`, top: `${rect.y - 8}px` });
  props.append(tooltip);
});
on(52.94, () => { tooltip?.remove(); tooltip = null; });
move(53.18, 54.32, () => ({ x: 1350, y: 705 }), .18);

export function resetDirection() {
  pointer = initial;
  frame = -1;
  angle = 0;
  path = null;
  lastClick = -100;
  popup = null;
  drag = null;
  endingView = null;
  tooltip = null;
  plannerToolsOpen = false;
  lastPlannerHover = -100;
  priorScene = '';
  caretField = null;
  props.replaceChildren();
  inspection.credit = 0;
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
  if (seconds >= 14.93 && seconds < 24) updatePlannerHover();
  frameStrictness(seconds);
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

  const metrics = root.querySelector<HTMLElement>('.control-metrics');
  if (metrics) {
    metrics.scrollTop = 210 * ramp(seconds, 50.97, 51.69) * (1 - ramp(seconds, 53.16, 54.03));
    const today = metrics.querySelector<HTMLElement>(cell);
    if (today) {
      const credit = .74 + .26 * ramp(seconds, 51.43, 51.94);
      today.style.setProperty('--heatmap-intensity', `${100 * Math.min(Number(today.dataset.level) / 4, credit)}%`);
    }
  }
  if (drag) {
    drag.ghost.style.left = `${pointer.x - drag.offset.x}px`;
    drag.ghost.style.top = `${pointer.y - drag.offset.y}px`;
    const grid = localRect(drag.grid);
    const sidebar = root.querySelector('#planner-sidebar');
    const sidebarRect = sidebar ? localRect(sidebar) : null;
    const gridStart = sidebarRect ? Math.max(grid.x, sidebarRect.x + sidebarRect.width) : grid.x;
    if (pointer.x > gridStart && pointer.y > grid.y) {
      const { grid: target, transfer } = drag;
      flushSync(() => dragEvent(target, 'dragover', transfer));
    }
  }
  if (popup) {
    for (const row of popup.children) {
      const rect = localRect(row);
      (row as HTMLElement).dataset.hover = String(pointer.x >= rect.x && pointer.x <= rect.x + rect.width
        && pointer.y >= rect.y && pointer.y <= rect.y + rect.height);
    }
  }
  if (seconds < 15) {
    root.querySelectorAll<HTMLElement>('.task-queue-row').forEach((row, index) => {
      const entry = ramp(seconds, taskBeats[index].submit, taskBeats[index].submit + .27);
      row.style.opacity = String(entry);
      row.style.transform = `translateY(${(1 - entry) * 8}px)`;
    });
  }
  animatedStats(seconds);
  renderDirection(seconds);
}
