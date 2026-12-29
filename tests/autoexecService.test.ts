import { bindRenderer } from '../services/electron/validatedIpc';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface HoistedMocks {
  notifications: Array<{
    opts: { title: string; body: string };
    shown: boolean;
    handlers: Record<string, Array<() => void>>;
  }>;
  ipcHandlers: Map<string, (...args: Array<unknown>) => unknown>;
  sentMessages: Array<{ channel: string; payload: unknown }>;
}

const { notifications, ipcHandlers, sentMessages } = vi.hoisted<HoistedMocks>(() => ({
  notifications: [],
  ipcHandlers: new Map(),
  sentMessages: [],
}));

vi.mock('electron', () => {
  class MockNotification {
    static isSupported = () => true;
    opts: { title: string; body: string };
    shown = false;
    handlers: Record<string, Array<() => void>> = {};
    constructor(opts: { title: string; body: string }) {
      this.opts = opts;
      notifications.push(this as unknown as (typeof notifications)[number]);
    }
    show() {
      this.shown = true;
    }
    on(evt: string, cb: () => void) {
      (this.handlers[evt] = this.handlers[evt] || []).push(cb);
    }
  }
  return {
    BrowserWindow: class {},
    Notification: MockNotification,
    ipcMain: {
      handle: vi.fn((channel: string, fn: (...args: unknown[]) => unknown) => {
        ipcHandlers.set(channel, fn);
      }),
    },
    powerMonitor: { on: vi.fn() },
  };
});

import { AutoExecService } from '../services/electron/autoexec';
import { ControlAppData, ScheduleBlock, StudyMode } from '../src/desktop/types';

const tmpDirs: string[] = [];
function tmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'control-autoexec-svc-'));
  tmpDirs.push(dir);
  return dir;
}

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function atToday(h: number, m: number): number {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

function makeMode(): StudyMode {
  return {
    id: 'm1', name: 'Deep Work', description: 'd', icon: 'target', color: '#38bdf8',
    workDuration: 50, breakDuration: 10, cycles: 1, longBreakDuration: 20, longBreakInterval: 4,
    blocklist: [], blockedApps: [], allowlist: [], allowBreakWebsites: true, countTowardStats: true,
    isChillMode: false, blockingStrategy: 'none', order: 0, createdAt: '',
  };
}

function makeBlock(id: string, start: string, end: string): ScheduleBlock {
  return {
    id, date: localToday(), startTime: start, endTime: end,
    modeId: 'm1', modeName: `Block ${id}`, modeIcon: 'target', modeColor: '#38bdf8',
    workDuration: 50, breakDuration: 10, cycles: 1, status: 'approved',
  };
}

function makeData(blocks: ScheduleBlock[], enabled = true): ControlAppData {
  return {
    modes: [makeMode()],
    sessions: [],
    tasks: [],
    activeSession: null,
    settings: {
      theme: 'dark', soundEnabled: true, soundVolume: 0.5, launchAtLogin: false,
      autoStartBreaks: true, autoStartWork: true, defaultModeId: 'm1',
      blockingEnabled: false, blockingStrategy: 'none',
      googleCalendar: { connected: false, calendarId: 'primary' },
      minimalModeOnControl: false,
      autoExecute: { enabled, notifyLeadMinutes: 5 },
    } as ControlAppData['settings'],
    plans: {
      [localToday()]: {
        date: localToday(), goals: [], timeWindows: [], blocks,
        isApproved: true, updatedAt: '',
      },
    },
  };
}

interface Harness {
  service: AutoExecService;
  dir: string;
  data: { current: ControlAppData };
  ackStart: (started?: boolean, reason?: string) => Promise<void>;
  ackEnd: (ended?: boolean) => Promise<void>;
  records: () => Record<string, Record<string, unknown>>;
}

function setup(blocks: ScheduleBlock[], enabled = true): Harness {
  const dir = tmpDir();
  const data = { current: makeData(blocks, enabled) };
  const frame = { url: 'file:///control/index.html' };
  const webContents = {
    mainFrame: frame, setWindowOpenHandler: vi.fn(), on: vi.fn(),
    send: vi.fn((channel: string, payload: unknown) => {
      sentMessages.push({ channel, payload });
    }),
  };
  bindRenderer(webContents, frame.url);
  const event = { sender: webContents, senderFrame: frame };
  const service = new AutoExecService({
    dataDir: dir,
    getData: () => data.current,
    getWindow: () => ({ isDestroyed: () => false, webContents }) as unknown as import('electron').BrowserWindow,
    showWindow: vi.fn(),
  });
  service.registerIpc();
  service.start();

  const lastPayload = (channel: string) =>
    [...sentMessages].reverse().find((m) => m.channel === channel)?.payload as
      | { requestId: string; blockId: string; date: string }
      | undefined;

  return {
    service,
    dir,
    data,
    ackStart: async (started = true, reason?: string) => {
      const payload = lastPayload('control:autoExec:start');
      expect(payload).toBeDefined();
      const fn = ipcHandlers.get('control:autoExec:startResult');
      expect(fn).toBeDefined();
      await fn!(event, { success: true, started, ...(reason ? { reason } : {}) }, payload!.requestId);
      await vi.advanceTimersByTimeAsync(0);
    },
    ackEnd: async (ended = true) => {
      const payload = lastPayload('control:autoExec:end');
      expect(payload).toBeDefined();
      const fn = ipcHandlers.get('control:autoExec:endResult');
      expect(fn).toBeDefined();
      await fn!(event, { success: true, ended }, payload!.requestId);
      await vi.advanceTimersByTimeAsync(0);
    },
    records: () => {
      const file = path.join(dir, 'autoexec', 'state.json');
      if (!fs.existsSync(file)) return {};
      return (JSON.parse(fs.readFileSync(file, 'utf-8')) as { records: Record<string, Record<string, unknown>> }).records;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  notifications.length = 0;
  ipcHandlers.clear();
  sentMessages.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('AutoExecService scheduling', () => {
  it('suppresses reminders for the active task, including an early session, while notifying other tasks', async () => {
    vi.setSystemTime(atToday(13, 50));
    const h = setup([
      { ...makeBlock('linked', '14:00', '15:00'), taskId: 'task-a' },
      { ...makeBlock('mirror', '14:00', '15:00') },
      { ...makeBlock('other', '14:00', '15:00'), taskId: 'task-b' },
      { ...makeBlock('unlinked', '14:00', '15:00') },
    ]);
    h.data.current.tasks = [{ id: 'task-a', source: 'calendar', sourceId: 'mirror' } as ControlAppData['tasks'][number]];
    h.data.current.activeSession = { activeTaskId: 'task-a', taskIds: ['task-a', 'task-b'] } as ControlAppData['activeSession'];
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(notifications.map(note => note.opts.body)).toEqual([
      expect.stringContaining('Block other'),
      expect.stringContaining('Block unlinked'),
    ]);
    expect(h.records()[`linked|${localToday()}|14:00`].notifiedAt).toBeDefined();
    expect(h.records()[`mirror|${localToday()}|14:00`].notifiedAt).toBeDefined();

    h.data.current.activeSession = null;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(notifications).toHaveLength(2);
    h.service.stop();
  });

  it('starts the first due task and marks the competing start as a schedule conflict', async () => {
    vi.setSystemTime(atToday(13, 59));
    const h = setup([makeBlock('first', '14:00', '14:30'), makeBlock('second', '14:00', '14:45')]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sentMessages.filter(message => message.channel === 'control:autoExec:start')).toMatchObject([
      { payload: { blockId: 'first', startAtMs: atToday(14, 0), endAtMs: atToday(14, 30) } },
    ]);
    await h.ackStart();
    expect(h.records()[`second|${localToday()}|14:00`].skipReason).toBe('schedule-conflict');
    h.service.stop();
  });

  it('tries the other due task when the first changed before it could start', async () => {
    vi.setSystemTime(atToday(13, 59));
    const h = setup([makeBlock('first', '14:00', '14:30'), makeBlock('second', '14:00', '14:45')]);
    await vi.advanceTimersByTimeAsync(60_000);
    await h.ackStart(false, 'schedule-changed');
    expect(sentMessages.filter(message => message.channel === 'control:autoExec:start')).toMatchObject([
      { payload: { blockId: 'first' } }, { payload: { blockId: 'second' } },
    ]);
    await h.ackStart();
    h.service.stop();
  });

  it('uses the original deadline after a block is removed and the system wakes the next day', async () => {
    vi.setSystemTime(atToday(23, 39));
    const h = setup([makeBlock('late', '23:40', '23:55')]);
    const date = localToday();
    const endAtMs = atToday(23, 55);
    await vi.advanceTimersByTimeAsync(60_000);
    await h.ackStart();
    h.data.current = makeData([], false);
    h.service.onLocalDataSaved();
    await vi.advanceTimersByTimeAsync(2000);
    vi.setSystemTime(endAtMs + 10 * 60_000);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(sentMessages.filter(message => message.channel === 'control:autoExec:end')).toMatchObject([
      { payload: { blockId: 'late', date, endAtMs } },
    ]);
    await h.ackEnd();
    expect(h.records()[`late|${date}|23:40`].endedAt).toBeDefined();
    h.service.stop();
  });

  it('ends a scheduled block before starting the next one at the same boundary', async () => {
    vi.setSystemTime(atToday(13, 59));
    const h = setup([makeBlock('first', '14:00', '14:10'), makeBlock('second', '14:10', '14:20')]);
    await vi.advanceTimersByTimeAsync(60_000 + 4_000);
    await h.ackStart();
    await vi.advanceTimersByTimeAsync(9 * 60_000 + 56_000);
    expect(sentMessages.filter((m) => m.channel === 'control:autoExec:end')).toHaveLength(1);
    expect(sentMessages.filter((m) => m.channel === 'control:autoExec:start')).toHaveLength(1);
    await h.ackEnd();
    const starts = sentMessages.filter((m) => m.channel === 'control:autoExec:start');
    expect(starts).toHaveLength(2);
    expect((starts[1].payload as { blockId: string }).blockId).toBe('second');
    await h.ackStart();
    h.service.stop();
  });

  it('notifies once at lead time and starts at the scheduled time', async () => {
    vi.setSystemTime(atToday(13, 0));
    const h = setup([makeBlock('b1', '14:00', '15:00')]);
    await vi.advanceTimersByTimeAsync(4000); // startup reconcile

    // 13:55 — the reminder fires exactly once through the real mechanism.
    await vi.advanceTimersByTimeAsync(55 * 60_000);
    expect(notifications).toHaveLength(1);
    expect(notifications[0].shown).toBe(true);
    expect(notifications[0].opts.body).toContain('Block b1');
    expect(notifications[0].opts.body).toContain('5 minutes');
    expect(h.records()['b1|' + localToday() + '|14:00'].notifiedAt).toBeDefined();

    // No duplicate while the window is still open.
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(notifications).toHaveLength(1);

    // 14:00 — start request carries block identity + request id.
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    const start = sentMessages.filter((m) => m.channel === 'control:autoExec:start');
    expect(start).toHaveLength(1);
    const payload = start[0].payload as { blockId: string; date: string; requestId: string };
    expect(payload.blockId).toBe('b1');
    expect(payload.date).toBe(localToday());
    expect(payload.requestId).toMatch(/^start-/);

    await h.ackStart(true);
    expect(h.records()['b1|' + localToday() + '|14:00'].startedAt).toBeDefined();

    // No second start while running.
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(sentMessages.filter((m) => m.channel === 'control:autoExec:start')).toHaveLength(1);

    // 15:00 — end request; ack completes the occurrence.
    await vi.advanceTimersByTimeAsync(50 * 60_000);
    expect(sentMessages.filter((m) => m.channel === 'control:autoExec:end')).toHaveLength(1);
    await h.ackEnd(true);
    expect(h.records()['b1|' + localToday() + '|14:00'].endedAt).toBeDefined();
    h.service.stop();
  });

  it('does nothing while disabled', async () => {
    vi.setSystemTime(atToday(13, 0));
    const h = setup([makeBlock('b1', '14:00', '15:00')], false);
    await vi.advanceTimersByTimeAsync(3 * 3600_000);
    expect(notifications).toHaveLength(0);
    expect(sentMessages).toHaveLength(0);
    expect(h.records()).toEqual({});
    h.service.stop();
  });

  it('still reminds when automatic starts are off, and never starts', async () => {
    vi.setSystemTime(atToday(13, 0));
    const h = setup([makeBlock('b1', '14:00', '15:00')], false);
    h.data.current.settings.autoExecute = { enabled: false, reminders: true, notifyLeadMinutes: 5 };
    h.service.onLocalDataSaved();
    await vi.advanceTimersByTimeAsync(3 * 3600_000);
    expect(notifications).toHaveLength(1);
    expect(sentMessages).toHaveLength(0);
    h.service.stop();
  });

  it('starts without reminding when reminders are off', async () => {
    vi.setSystemTime(atToday(13, 50));
    const h = setup([makeBlock('b1', '14:00', '15:00')]);
    h.data.current.settings.autoExecute = { enabled: true, reminders: false, notifyLeadMinutes: 5 };
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    expect(notifications).toHaveLength(0);
    expect(sentMessages.length).toBeGreaterThan(0);
    h.service.stop();
  });

  it('does not remind about a finished task', async () => {
    vi.setSystemTime(atToday(13, 50));
    const h = setup([{ ...makeBlock('b1', '14:00', '15:00'), taskId: 'task-a' }, makeBlock('mirror', '14:00', '15:00')]);
    h.data.current.tasks = [
      { id: 'task-a', completed: true }, { id: 'task-b', source: 'calendar', sourceId: 'mirror', completed: true },
    ] as ControlAppData['tasks'];
    await vi.advanceTimersByTimeAsync(8 * 60_000);
    expect(notifications).toHaveLength(0);
    h.service.stop();
  });

  it('records a renderer decline as skipped (manual session wins)', async () => {
    vi.setSystemTime(atToday(13, 59));
    const h = setup([makeBlock('b1', '14:00', '15:00')]);
    await vi.advanceTimersByTimeAsync(4000 + 60_000 + 1000);
    await h.ackStart(false, 'session-active');
    const rec = h.records()['b1|' + localToday() + '|14:00'];
    expect(rec.skippedAt).toBeDefined();
    expect(rec.skipReason).toBe('session-active');
    // Terminal: no retries later.
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(sentMessages.filter((m) => m.channel === 'control:autoExec:start')).toHaveLength(1);
    h.service.stop();
  });

  it('invalidates a rescheduled event and never fires the old time', async () => {
    vi.setSystemTime(atToday(13, 0));
    const h = setup([makeBlock('b1', '14:00', '15:00')]);
    await vi.advanceTimersByTimeAsync(4000);
    // Move the event to 16:00 before anything fires.
    h.data.current = makeData([makeBlock('b1', '16:00', '17:00')]);
    h.service.onLocalDataSaved();
    await vi.advanceTimersByTimeAsync(2000);
    expect(h.records()[`b1|${localToday()}|14:00`]).toBeUndefined();
    // Old slot passes silently; new slot notifies + starts.
    await vi.advanceTimersByTimeAsync(61 * 60_000);
    expect(notifications).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2 * 3600_000);
    const starts = sentMessages.filter((m) => m.channel === 'control:autoExec:start');
    expect(starts).toHaveLength(1);
    h.service.stop();
  });

  it('recovers across restarts without duplicates or stale fires', async () => {
    vi.setSystemTime(atToday(13, 0));
    // Simulate: notify fired, then app quit before the start.
    const h1 = setup([makeBlock('b1', '14:00', '15:00')]);
    await vi.advanceTimersByTimeAsync(4000 + 55 * 60_000);
    expect(notifications).toHaveLength(1);
    const before = { ...h1.records() };
    h1.service.stop();

    // "Restart": brand-new service, same state file, clock past start+grace.
    notifications.length = 0;
    sentMessages.length = 0;
    const data = { current: makeData([makeBlock('b1', '14:00', '15:00')]) };
    const webContents = { send: vi.fn((c: string, p: unknown) => sentMessages.push({ channel: c, payload: p })) };
    const second = new AutoExecService({
      dataDir: h1.dir,
      getData: () => data.current,
      getWindow: () => ({ isDestroyed: () => false, webContents }) as unknown as import('electron').BrowserWindow,
      showWindow: vi.fn(),
    });
    second.registerIpc();
    second.start();
    vi.setSystemTime(atToday(14, 30));
    await vi.advanceTimersByTimeAsync(4000 + 65_000);
    // No duplicate notification, no late start — terminal skip instead.
    expect(notifications).toHaveLength(0);
    expect(sentMessages.filter((m) => m.channel === 'control:autoExec:start')).toHaveLength(0);
    const recs = JSON.parse(
      fs.readFileSync(path.join(h1.dir, 'autoexec', 'state.json'), 'utf-8')
    ) as { records: Record<string, { skippedAt?: string; skipReason?: string }> };
    const rec = recs.records[`b1|${localToday()}|14:00`];
    expect(rec.skippedAt).toBeDefined();
    expect(rec.skipReason).toBe('missed');
    expect(before[`b1|${localToday()}|14:00`].notifiedAt).toBeDefined();
    second.stop();
  });
});

describe('planned sessions that used to be skipped', () => {
  const starts = () => sentMessages.filter(message => message.channel === 'control:autoExec:start').length;

  it('starts late, within the grace period, when the window was not there on time', async () => {
    vi.setSystemTime(atToday(13, 59));
    const h = setup([makeBlock('a', '14:00', '15:00')]);
    const opts = (h.service as unknown as { opts: { getWindow: () => unknown } }).opts;
    const getWindow = opts.getWindow;
    opts.getWindow = () => null;
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(starts()).toBe(0);
    opts.getWindow = getWindow;
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(starts()).toBe(1);
    await h.ackStart();
    h.service.stop();
  });

  it('gives up after the grace period', async () => {
    vi.setSystemTime(atToday(13, 59));
    const h = setup([makeBlock('a', '14:00', '15:00')]);
    const opts = (h.service as unknown as { opts: { getWindow: () => unknown } }).opts;
    const getWindow = opts.getWindow;
    opts.getWindow = () => null;
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    opts.getWindow = getWindow;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(starts()).toBe(0);
    h.service.stop();
  });

  it('starts one that ends at midnight', async () => {
    vi.setSystemTime(atToday(22, 59));
    const h = setup([makeBlock('late', '23:00', '24:00')]);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(starts()).toBe(1);
    h.service.stop();
  });
});
