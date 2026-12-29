import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type { ControlAppData, ActiveSessionState, ControlSession, ScheduleBlock } from '../../src/desktop/types';
import { DATA_DIR, IS_MAC } from './platform';
import { atomicText } from './safeFiles';
import { toLocalDateStr } from '../../src/desktop/services/calendarGrid';
import { GOOGLE_TASK_LABEL, googleTaskBlockFilter, googleTaskFilter, isGoogleBlock } from '../../src/desktop/services/googleDataScope';

/**
 * The widget snapshot is an unencrypted file read by another process, so it
 * never carries Google-derived titles: they are replaced with neutral labels.
 */
const GOOGLE_EVENT_LABEL = 'Calendar event';

/**
 * Bridges the app's state to the native macOS WidgetKit widgets.
 *
 * Widgets run in a separate extension process, so we publish a
 * small, stable JSON snapshot to a well-known path in the app's data dir that
 * the extension reads on its timeline tick. Keeping the schema in one file here
 * (and mirrored in services/macos/ControlWidgets/Sources/Shared/WidgetModels.swift) keeps
 * both sides in sync.
 */

const STATE_DIR = DATA_DIR;
const STATE_FILE = path.join(STATE_DIR, 'widget-state.json');

/**
 * The widget extension is sandboxed (PlugInKit requires it), so inside the
 * extension `NSHomeDirectory()` points at the app's *container* rather than the
 * real home. The widget resolves the real home itself and reads the primary
 * file from there (allowed by its home-relative sandbox exception), but we
 * also mirror the snapshot into the extension's container so the widget keeps
 * working even if that exception is unavailable.
 *
 * The container directory is only written to when macOS has already created
 * it — creating it by hand would leave the container without the metadata the
 * container manager expects.
 */
const WIDGET_CONTAINER_FILE = path.join(
  os.homedir(),
  'Library',
  'Containers',
  'com.control.widgets.ControlWidgets',
  'Data',
  'widget-state.json'
);

/** Bump whenever the shape below changes in a breaking way. */
export const WIDGET_STATE_SCHEMA_VERSION = 1;

export interface WidgetSession {
  active: boolean;
  modeName: string;
  modeColor: string;
  phase: string;
  phaseLabel: string;
  isPaused: boolean;
  /** Epoch ms when the current phase ends, or null when paused/inactive. */
  endsAt: number | null;
  remainingSeconds: number;
  currentCycle: number;
  totalCycles: number;
  currentTask: string | null;
}

export interface WidgetBlock {
  id: string;
  title: string;
  startTime: string;
  endTime: string;
  modeName: string;
  color: string;
  status: string;
}

export interface WidgetStats {
  focusMinutesToday: number;
  cyclesToday: number;
  sessionsToday: number;
  streakDays: number;
}

export interface WidgetNote {
  text: string;
  updatedAt: string;
  taskTitle: string | null;
}

export interface WidgetState {
  schemaVersion: number;
  updatedAt: string;
  name: string;
  session: WidgetSession;
  today: { date: string; blocks: WidgetBlock[] };
  stats: WidgetStats;
  note: WidgetNote | null;
}

/** Local calendar date of an epoch-ms / ISO timestamp, or null if unparseable. */
function localDateOf(value: string | number | undefined | null): string | null {
  if (value === undefined || value === null) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return toLocalDateStr(d);
}

const PHASE_LABELS: Record<string, string> = {
  work: 'Focus',
  short_break: 'Short Break',
  long_break: 'Long Break',
  chill: 'Chill',
};

function buildSession(session: ActiveSessionState | null): WidgetSession {
  const empty: WidgetSession = {
    active: false,
    modeName: '',
    modeColor: '#8e8e93',
    phase: 'idle',
    phaseLabel: 'Idle',
    isPaused: false,
    endsAt: null,
    remainingSeconds: 0,
    currentCycle: 0,
    totalCycles: 0,
    currentTask: null,
  };
  if (!session) return empty;

  const phaseMs = Math.max(0, (session.phaseDurationSeconds || 0) * 1000);
  const pausedMs = Math.max(0, (session.totalPauseSecondsThisPhase || 0) * 1000);
  let endsAt: number | null = null;
  // The widget counts down to endsAt by itself. Seconds here would rewrite its file all the time.
  let remainingSeconds = 0;

  if (session.isPaused && session.pauseStartedAt) {
    const elapsedBeforePause = session.pauseStartedAt - session.phaseStartTime - pausedMs;
    remainingSeconds = Math.max(0, Math.round((phaseMs - elapsedBeforePause) / 1000));
  } else {
    endsAt = session.phaseStartTime + phaseMs + pausedMs;
  }

  return {
    active: true,
    modeName: session.modeName || 'Control',
    modeColor: session.modeColor || '#8e8e93',
    phase: session.phase || 'work',
    phaseLabel: PHASE_LABELS[session.phase] || 'Focus',
    isPaused: !!session.isPaused,
    endsAt,
    remainingSeconds,
    currentCycle: session.currentCycle || 0,
    totalCycles: session.totalCycles || 0,
    currentTask: null,
  };
}

function blockTitle(block: ScheduleBlock): string {
  const title = (block as { title?: string }).title;
  if (title && title.trim()) return title.trim();
  if (block.modeName && block.modeName.trim()) return block.modeName.trim();
  return 'Planned block';
}

function buildTodayBlocks(data: ControlAppData, today: string): WidgetBlock[] {
  const plan = data.plans?.[today];
  const blocks = plan?.blocks || [];
  const hasGoogleTitle = googleTaskBlockFilter(data);
  return blocks
    .filter((b) => !b.allDay)
    .slice()
    .sort((a, b) => a.startTime.localeCompare(b.startTime))
    .map((b) => ({
      id: b.id,
      title: isGoogleBlock(b) ? GOOGLE_EVENT_LABEL : hasGoogleTitle(b) ? GOOGLE_TASK_LABEL : blockTitle(b),
      startTime: b.startTime,
      endTime: b.endTime,
      modeName: isGoogleBlock(b) || hasGoogleTitle(b) ? '' : b.modeName || '',
      color: b.modeColor || '#8e8e93',
      status: b.status || 'proposed',
    }));
}

function sessionMinutes(s: ControlSession): number {
  if (typeof s.actualWorkSeconds === 'number') return s.actualWorkSeconds / 60;
  if (typeof s.actualWorkMinutes === 'number') return s.actualWorkMinutes;
  if (typeof s.wallMinutes === 'number') return s.wallMinutes;
  return 0;
}

function buildStats(data: ControlAppData, today: string): WidgetStats {
  const sessions = Array.isArray(data.sessions) ? data.sessions : [];
  const counted = sessions.filter((s) => s.countTowardStats !== false);

  let focusMinutesToday = 0;
  let cyclesToday = 0;
  let sessionsToday = 0;
  const activeDays = new Set<string>();

  for (const s of counted) {
    const date = localDateOf(s.startTime);
    if (!date) continue;
    if (sessionMinutes(s) > 0 || (s.completedCycles || 0) > 0) activeDays.add(date);
    if (s.daySeconds) focusMinutesToday += (s.daySeconds[today] || 0) / 60;
    if (date === today) {
      if (!s.daySeconds) focusMinutesToday += sessionMinutes(s);
      cyclesToday += s.completedCycles || 0;
      sessionsToday += 1;
    }
  }

  focusMinutesToday = Math.round(focusMinutesToday);

  // Fold in the in-progress session so the widget isn't stale mid-session.
  if (data.activeSession && data.activeSession.countTowardStats !== false) {
    focusMinutesToday += Math.round((data.activeSession.daySeconds
      ? data.activeSession.daySeconds[today] || 0 : data.activeSession.accumulatedWorkSeconds || 0) / 60);
    cyclesToday += data.activeSession.completedCyclesCount || 0;
  }

  // Streak: consecutive days ending today (or yesterday if today has none yet).
  let streakDays = 0;
  const cursor = new Date(`${today}T00:00:00`);
  if (!activeDays.has(toLocalDateStr(cursor))) cursor.setDate(cursor.getDate() - 1);
  for (;;) {
    const key = toLocalDateStr(cursor);
    if (activeDays.has(key)) {
      streakDays += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }

  return {
    focusMinutesToday: Math.max(0, Math.round(focusMinutesToday)),
    cyclesToday: Math.max(0, cyclesToday),
    sessionsToday,
    streakDays,
  };
}

function buildNote(data: ControlAppData, protectedTaskIds: ReadonlySet<string>): WidgetNote | null {
  const notes = Array.isArray(data.notes) ? data.notes : [];
  if (!notes.length) return null;
  const latest = notes
    .slice()
    .sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''))[0];
  if (!latest?.content?.trim()) return null;
  const redactTitle = latest.taskId && (protectedTaskIds.has(latest.taskId) || latest.taskId.startsWith('gtask-'));
  return {
    text: latest.content.trim().slice(0, 280),
    updatedAt: latest.updatedAt || latest.createdAt || '',
    taskTitle: redactTitle && latest.taskTitle ? GOOGLE_TASK_LABEL : latest.taskTitle || null,
  };
}

export function buildWidgetState(data: ControlAppData): WidgetState {
  const today = toLocalDateStr(new Date());
  const session = buildSession(data.activeSession);
  // Attach the active task title to the session snapshot (kept separate above
  // so buildSession stays free of task lookups).
  const fromGoogle = googleTaskFilter(data);
  const protectedTaskIds = new Set(data.tasks.filter(fromGoogle).map(task => task.id));
  const taskTitle = (task?: ControlAppData['tasks'][number]) => task ? (protectedTaskIds.has(task.id) ? GOOGLE_TASK_LABEL : task.title || null) : null;
  if (session.active) {
    if (data.activeSession?.activeTaskId) {
      const task = (data.tasks || []).find((t) => t.id === data.activeSession?.activeTaskId);
      session.currentTask = taskTitle(task);
    } else if (data.activeSession?.taskIds?.length) {
      const remainingId = data.activeSession.taskIds.find(
        (id) => data.tasks.some((t) => t.id === id && !t.completed)
      ) || data.activeSession.taskIds[0];
      const task = (data.tasks || []).find((t) => t.id === remainingId);
      session.currentTask = taskTitle(task);
    }
  }

  return {
    schemaVersion: WIDGET_STATE_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    name: (data.settings?.userName || '').trim(),
    session,
    today: { date: today, blocks: buildTodayBlocks(data, today) },
    stats: buildStats(data, today),
    note: buildNote(data, protectedTaskIds),
  };
}

/** Atomically write the widget snapshot. Never throws — widgets are best-effort. */
let lastWrittenSignature: string | null = null;

export function writeWidgetState(data: ControlAppData): boolean {
  try {
    const state = buildWidgetState(data);
    // `updatedAt` changes on every build, so it must not force a rewrite on
    // its own. If the payload is otherwise identical and the file still
    // exists, the 15s widget poller can skip the disk entirely (idle Macs were
    // rewriting two files per poll).
    const { updatedAt: _updatedAt, ...stable } = state;
    const signature = JSON.stringify(stable);
    if (lastWrittenSignature === signature && fs.existsSync(STATE_FILE)) {
      return true;
    }

    if (!fs.existsSync(STATE_DIR)) fs.mkdirSync(STATE_DIR, { recursive: true });
    const contents = JSON.stringify(state, null, 2);
    atomicText(STATE_FILE, contents);

    // Mirror into the widget extension's sandbox container (only when macOS
    // has already created it) so the widget has a second, sandbox-native
    // source to read from.
    try {
      const containerDir = path.dirname(WIDGET_CONTAINER_FILE);
      if (IS_MAC && fs.existsSync(containerDir)) {
        atomicText(WIDGET_CONTAINER_FILE, contents);
      }
    } catch (err) {
      console.warn('Failed to mirror widget state into the widget container:', err);
    }
    lastWrittenSignature = signature;
    return true;
  } catch (err) {
    console.warn('Failed to write widget state:', err);
    return false;
  }
}

export { STATE_FILE as WIDGET_STATE_FILE };
