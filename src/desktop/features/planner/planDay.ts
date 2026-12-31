import { language, tr } from '../../language';
import { formatTime12h, hhmmToMinutes, minutesToHHMM } from '../../services/calendarGrid';
import { blockKindOf } from '../../services/scheduleBlockKind';
import { taskQueuePriority } from '../../services/taskPriorityQueue';
import { taskTiming, timingWall } from '../../services/taskTiming';
import { stripDateSuffix } from '../../services/taskTitles';
import type { ControlAppData, ScheduleBlock, TaskItem } from '../../types';
import { moveBlockTo, notLate, openBlocksOf, planFrom, save, timedBlock, type Google } from './findTime';
import { blockSpan, cyclePlanFor, cycleTaskBlock, freeSpans, freeTaskBlock, nearestStart, needsPlacing, placementsByTask, type Span } from './placeTask';

/** A day that has not come yet starts at nine. */
const MORNING = 9 * 60;
/** From here on the evening is free, and planning is about tomorrow. */
export const EVENING = 21 * 60;
const LATEST = 23 * 60;
/** A short task shares one sitting with other short ones. */
const QUICK = 20;
const SITTING = 60;
const REST = 15;
const LONG_REST = 30;
const LONG_WORK = 90;
/** Room to arrive and to leave around an event. */
const AROUND_EVENT = 10;
const MEAL = 45;
const MEALS = [
  { between: { start: 12 * 60, end: 14 * 60 }, wanted: 12 * 60 + 30, name: /lunch|обед/i },
  { between: { start: 18 * 60, end: 20 * 60 }, wanted: 18 * 60 + 30, name: /dinner|supper|ужин/i },
];

/** One block to come: a missed one that moves, one cycle, or the whole task. */
interface Piece { length: number; missed?: { block: ScheduleBlock; timed: ScheduleBlock }; cycle?: { index: number; total: number } }
interface Candidate {
  task: TaskItem;
  /** Lower goes first. */
  rank: number;
  pieces: Piece[];
  /** The break between its cycles. */
  rest: number;
  quick: boolean;
  /** Meant for today, and nothing of it has a time yet. */
  due: boolean;
  /** Not before the blocks it already has that day. */
  from: number;
}
/** What is placed as one: a task with its breaks, or several quick tasks. */
interface Unit { rank: number; mode?: string; parts: { owner: Candidate; length: number; gap: number }[]; from: number; rest: number }
type Starts = Map<string, number[]>;

interface PlanDayOptions {
  /** Tasks being worked on right now. They stay as they are. */
  busyWith?: readonly string[];
  /** Plan just this task, and bring it along from an earlier day even if it had a time there. */
  only?: string;
}

export interface DayPlanResult {
  data: ControlAppData;
  /** New places, in the order of the day. */
  planned: { taskId: string; blockId: string }[];
  /** Only some of their cycles found room. */
  partly: TaskItem[];
  /** No room for these. */
  left: TaskItem[];
  /** Planning went no later than this minute. */
  until: number;
}

const roundUp = (minutes: number) => Math.ceil(minutes / 5) * 5;
const restAfter = (work: number) => work >= LONG_WORK ? LONG_REST : REST;
const sum = (numbers: number[]) => numbers.reduce((total, item) => total + item, 0);

/** The first start of a length, on a round five minutes. */
function firstStart(free: readonly Span[], length: number): number | undefined {
  const span = free.find(item => roundUp(item.start) + length <= item.end);
  return span && roundUp(span.start);
}

/** Tasks in the order they get their time. Quick ones come together, after the others of the same importance. */
function unitsOf(tasks: readonly Candidate[], alone: ReadonlySet<Candidate>): Unit[] {
  const units: Unit[] = [];
  let sitting: Unit | undefined;
  for (const task of tasks) {
    const parts = task.pieces.map(({ length }) => ({ owner: task, length, gap: task.rest }));
    if (!task.quick) {
      units.push({ rank: task.rank, mode: task.task.modeId, parts, from: task.from, rest: restAfter(sum(parts.map(part => part.length))) });
      continue;
    }
    const part = { ...parts[0], gap: 5 + roundUp(parts[0].length) - parts[0].length };
    if (!alone.has(task) && sitting && sum(sitting.parts.map(item => item.length)) + part.length <= SITTING) {
      sitting.parts.push(part);
      sitting.from = Math.max(sitting.from, task.from);
      continue;
    }
    const unit = { rank: task.rank + .5, parts: [part], from: task.from, rest: REST };
    if (!alone.has(task)) sitting = unit;
    units.push(unit);
  }
  units.sort((a, b) => a.rank - b.rank);
  // Two in a row under the same mode change places with an equal one from another mode.
  for (let index = 1; index < units.length; index++) {
    const before = units[index - 1].mode;
    if (!before || units[index].mode !== before) continue;
    const other = units.findIndex((unit, at) => at > index && unit.rank === units[index].rank && unit.mode !== before);
    if (other > 0) units.splice(index, 0, ...units.splice(other, 1));
  }
  return units;
}

/** Give every unit the first stretch that holds all of it, or else spread it out. Undefined when something has no room. */
function layOut(units: readonly Unit[], events: readonly Span[], fixed: readonly (Span & { rest: number })[], within: Span): Starts | undefined {
  const placed = [...fixed];
  const starts: Starts = new Map();
  for (const unit of units) {
    const free = (from: number) => freeSpans(
      [...events, ...placed.map(({ start, end, rest }) => ({ start: start - unit.rest, end: end + rest }))],
      { start: Math.max(from, within.start), end: within.end },
    );
    const length = sum(unit.parts.map(part => part.length + part.gap)) - unit.parts.at(-1)!.gap;
    let next = firstStart(free(unit.from), length);
    const whole = next !== undefined;
    const own: Span[] = [];
    for (const part of unit.parts) {
      const start: number | undefined = whole ? next : firstStart(free(own.length ? next! : unit.from), part.length);
      if (start === undefined) return undefined;
      starts.set(part.owner.task.id, [...(starts.get(part.owner.task.id) ?? []), start]);
      own.push({ start, end: start + part.length });
      next = start + part.length + part.gap;
    }
    placed.push(...own.map(span => ({ ...span, rest: unit.rest })));
  }
  return starts;
}

/** Add tasks one by one, as long as everything chosen so far still fits. A task with cycles may join with only the first ones. */
function choose(candidates: readonly Candidate[], events: readonly Span[], fixed: readonly (Span & { rest: number })[], within: Span) {
  let chosen: Candidate[] = [];
  let alone: ReadonlySet<Candidate> = new Set();
  let starts: Starts = new Map();
  const rest: Candidate[] = [];
  const join = (candidate: Candidate, byItself = false) => {
    const nextAlone = byItself ? new Set(alone).add(candidate) : alone;
    const found = layOut(unitsOf([...chosen, candidate], nextAlone), events, fixed, within);
    if (!found) return false;
    chosen = [...chosen, candidate];
    alone = nextAlone;
    starts = found;
    return true;
  };
  const short: { candidate: Candidate; some: number }[] = [];
  for (const candidate of candidates) {
    if (join(candidate) || (candidate.quick && join(candidate, true))) continue;
    let some = candidate.pieces.length - 1;
    while (some > 0 && !join({ ...candidate, pieces: candidate.pieces.slice(0, some) })) some--;
    short.push({ candidate, some: Math.max(0, some) });
  }
  for (const { candidate, some } of short) {
    const last = some ? starts.get(candidate.task.id)![some - 1] + candidate.pieces[some - 1].length + candidate.rest : 0;
    const pieces = candidate.pieces.slice(some);
    rest.push({ ...candidate, pieces, from: Math.max(candidate.from, last), quick: pieces.length === 1 && pieces[0].length <= QUICK });
  }
  return { starts: chosen.flatMap(({ task, pieces }) => pieces.map((piece, index) => ({ task, piece, start: starts.get(task.id)![index] }))), rest };
}

/** Room to eat, unless the calendar already has that meal or its time has passed. */
function mealsOn(blocks: readonly ScheduleBlock[], busy: readonly Span[], from: number): Span[] {
  return MEALS.flatMap(({ between, wanted, name }) => {
    if (from > wanted || blocks.some(block => name.test(block.modeName))) return [];
    const start = nearestStart(freeSpans(busy, between), MEAL, wanted);
    return start === undefined ? [] : [{ start, end: start + MEAL }];
  });
}

/**
 * Give every open task a time on one day.
 *
 * Tasks join one by one, late and important ones first, as long as the whole
 * day still fits. Each takes the first free stretch that holds all of it, quick
 * ones share a sitting, and there is a break after each. Lunch, dinner and the
 * late evening stay free. Whatever already has a time stays where it is.
 */
export function planDay(data: ControlAppData, date: string, now: { date: string; minutes: number }, google: Google,
  { busyWith = [], only }: PlanDayOptions = {}): DayPlanResult {
  const isToday = date === now.date;
  const within = isToday
    ? { start: planFrom(now.minutes), end: Math.max(EVENING, Math.min(LATEST, now.minutes + 90)) }
    : { start: MORNING, end: EVENING };
  const placements = placementsByTask(Object.values(data.plans).flatMap(plan => plan.blocks));
  const candidates: Candidate[] = [];
  const fixed: (Span & { rest: number })[] = [];
  const moving = new Set<string>();

  for (const task of data.tasks) {
    if (only && task.id !== only) continue;
    const day = task.scheduledDate;
    // Another day was chosen for it. Tomorrow only takes over from today in the evening.
    if (task.completed || busyWith.includes(task.id) || (day && day > date) ||
      (!isToday && !only && day === now.date && now.minutes < EVENING)) continue;
    const timing = taskTiming(task, data.modes);
    const own = openBlocksOf(data, task).filter(block => block.cycleIndex == null || block.cycleIndex > (task.cyclesCompleted ?? 0));
    const isMissed = (block: ScheduleBlock) => block.date < (only ? date : now.date) ||
      (block.date === now.date && !block.allDay && blockSpan(block).end <= now.minutes);
    const missed = own.filter(isMissed).sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
    const ahead = own.filter(block => !isMissed(block));
    if (ahead.some(block => block.date !== date)) continue;
    if (!own.length && day === date && task.scheduledTime) {
      const start = hhmmToMinutes(task.scheduledTime);
      const end = start + timingWall(timing);
      if (!isToday || end > now.minutes) { fixed.push({ start, end, rest: REST }); continue; }
    }

    const pieces: Piece[] = missed.flatMap(block => {
      const timed = timedBlock(block, timing);
      return timed ? [{ length: blockSpan(timed).end - blockSpan(timed).start, missed: { block, timed } }] : [];
    });
    if (needsPlacing(task, data.modes, placements)) {
      const cycles = cyclePlanFor(task, data.modes, placements);
      if (data.modes.some(mode => mode.id === task.modeId)) {
        pieces.push(...cycles.missingIndices.map(index => ({ length: timing.work, cycle: { index, total: cycles.total } })));
      } else pieces.push({ length: timingWall(timing) });
    }
    if (!pieces.length) continue;
    missed.forEach(block => moving.add(block.id));
    const late = missed.length > 0 || (!!day && day < now.date);
    const priority = taskQueuePriority(task);
    candidates.push({
      task, pieces, rest: timing.rest,
      // What was meant for this very day comes before the same kind of task without one.
      rank: (priority === 'high' || late ? 0 : priority === 'medium' ? 2 : 4) + (late && priority !== 'low' ? 0 : day === date ? .5 : 1),
      quick: pieces.length === 1 && pieces[0].length <= QUICK,
      due: isToday && day === date && !ahead.length,
      from: Math.max(0, ...ahead.filter(block => !block.allDay).map(block => blockSpan(block).end + timing.rest)),
    });
  }
  candidates.sort((a, b) => a.rank - b.rank);

  const there = (data.plans[date]?.blocks ?? []).filter(block => !block.allDay && !moving.has(block.id));
  const events: Span[] = [];
  for (const block of there) {
    const span = blockSpan(block);
    const kind = blockKindOf(block);
    if (kind === 'task') fixed.push({ ...span, rest: REST });
    else events.push(kind === 'event' ? { start: span.start - AROUND_EVENT, end: span.end + AROUND_EVENT } : span);
  }
  events.push(...mealsOn(there, [...there.map(blockSpan), ...fixed], within.start));

  // Filling one gap can leave another, so whatever is left tries again around what already has a place.
  // Pressing the button twice would do the same, so the second press finds nothing to change.
  const chosen: { task: TaskItem; piece: Piece; start: number }[] = [];
  let waiting = candidates;
  // Something for today that has no room before nine may take the late evening. The rest is planned around it.
  const stayUp = () => {
    for (const candidate of waiting.filter(({ due, task }) => due && !chosen.some(item => item.task === task))) {
      if (!choose([candidate], events, fixed, within).rest.length) continue;
      const { starts, rest } = choose([candidate], events, fixed, { ...within, end: Math.max(within.end, LATEST) });
      if (rest.length) continue;
      chosen.push(...starts);
      fixed.push(...starts.map(({ start, piece }) => ({ start, end: start + piece.length, rest: REST })));
      waiting = waiting.filter(item => item !== candidate);
    }
  };
  stayUp();
  for (;;) {
    const { starts, rest } = choose(waiting, events, fixed, within);
    waiting = rest;
    if (!starts.length) break;
    chosen.push(...starts);
    fixed.push(...starts.map(({ start, piece }) => ({ start, end: start + piece.length, rest: REST })));
  }
  stayUp();
  const placed = new Set(chosen.map(item => item.task));
  const partly = waiting.map(item => item.task).filter(task => placed.has(task));
  const left = waiting.map(item => item.task).filter(task => !placed.has(task));

  let next = data;
  const planned: (DayPlanResult['planned'][number] & { start: number })[] = [];
  const added: ScheduleBlock[] = [];
  for (const { task, piece: { length, missed, cycle }, start } of chosen) {
    const mode = data.modes.find(item => item.id === task.modeId);
    if (missed) next = moveBlockTo(next, missed.block, missed.timed, date, start, google);
    const block = missed?.block ?? (cycle && mode ? cycleTaskBlock(task, mode, cycle, length, date, start)
      : freeTaskBlock(task, data.modes, date, minutesToHHMM(start)));
    if (!block) continue;
    if (!missed) added.push(block);
    planned.push({ taskId: task.id, blockId: block.id, start });
  }
  if (added.length) next = save(next, date, [...(next.plans[date]?.blocks ?? []), ...added], google, { placingCycles: true });
  for (const task of placed) next = notLate(next, task.id, date);
  return { data: next, partly, left, until: within.end, planned: planned.sort((a, b) => a.start - b.start).map(({ taskId, blockId }) => ({ taskId, blockId })) };
}

/** What happened, in one short line. */
export function planMessage({ data, planned, partly, left, until }: DayPlanResult, isToday: boolean, only?: string): string {
  const ru = language === 'ru';
  const name = (task: TaskItem) => {
    const title = stripDateSuffix(task.title);
    const short = title.length > 28 ? `${title.slice(0, 27).trimEnd()}…` : title;
    return ru ? `«${short}»` : `“${short}”`;
  };
  const end = formatTime12h(minutesToHHMM(until));
  if (!planned.length) {
    if (left.length) return ru ? `${isToday ? 'Сегодня' : 'Завтра'} до ${end} больше ничего не помещается.` : `Nothing more fits before ${end}${isToday ? '' : ' tomorrow'}.`;
    return data.tasks.some(task => !task.completed) ? tr("Everything already has a time.") : tr("No tasks to plan.");
  }
  const task = only && !partly.length && data.tasks.find(item => item.id === only);
  if (task) {
    const time = formatTime12h(Object.values(data.plans).flatMap(plan => plan.blocks).find(block => block.id === planned[0].blockId)!.startTime);
    return ru ? `${name(task)}: ${isToday ? 'сегодня' : 'завтра'} в ${time}.` : `${name(task)} is planned for ${isToday ? 'today' : 'tomorrow'} at ${time}.`;
  }
  const count = new Set(planned.map(item => item.taskId)).size;
  return [
    ru ? `${isToday ? 'Запланировано на сегодня' : 'Запланировано на завтра'}: ${count}.`
      : `Planned ${count} task${count === 1 ? '' : 's'} for ${isToday ? 'today' : 'tomorrow'}.`,
    partly.length && (partly.length === 1 ? ru ? `${name(partly[0])}: только часть.` : `Only part of ${name(partly[0])} fits.`
      : ru ? `Частично: ${partly.length}.` : `${partly.length} fit only in part.`),
    left.length && (left.length === 1 ? ru ? `До ${end} не помещается ${name(left[0])}.` : `${name(left[0])} doesn’t fit before ${end}.`
      : ru ? `До ${end} не помещается ещё ${left.length}.` : `${left.length} more don’t fit before ${end}.`),
  ].filter(Boolean).join(' ');
}
