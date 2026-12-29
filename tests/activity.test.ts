import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIVITY_REPEAT_MS, attributeApp, timelineByDay, usageByApp } from '../src/desktop/services/activity';
import { normalizeData } from '../src/desktop/services/storage';
import { ActivityTracker, parseMacAppName } from '../services/electron/activity';
import type { ActivitySample, ControlAppData, StudyMode, TaskItem } from '../src/desktop/types';

function task(id: string, extra: Partial<TaskItem> = {}): TaskItem {
  return {
    id,
    title: id,
    completed: false,
    order: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

function mode(id: string, name: string): StudyMode {
  return {
    id,
    name,
    description: '',
    icon: 'Brain',
    color: '#000000',
    workDuration: 25,
    breakDuration: 5,
    cycles: 4,
    longBreakDuration: 15,
    longBreakInterval: 4,
    blocklist: [],
    blockedApps: [],
    allowlist: [],
    allowBreakWebsites: true,
    countTowardStats: true,
    isChillMode: false,
    blockingStrategy: 'none',
    order: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

// Fixed local timestamps: Wed Oct 14 2026.
const T_0900 = new Date(2026, 9, 14, 9, 0, 10).getTime();
const T_0900_LATE = new Date(2026, 9, 14, 9, 0, 50).getTime();
const T_0901 = new Date(2026, 9, 14, 9, 1, 5).getTime();
const T_0903 = new Date(2026, 9, 14, 9, 3, 0).getTime();
const T_OTHER_DAY = new Date(2026, 9, 13, 9, 0, 0).getTime();

function sample(t: number, app: string): ActivitySample {
  return { t, app };
}

describe('timelineByDay', () => {
  it('fills the minutes between switches, with last-wins and ascending order', () => {
    const samples = [
      sample(T_0903, 'Xcode'),
      sample(T_0900, 'Safari'),
      sample(T_0900_LATE, 'Xcode'),
      sample(T_0901, 'Notes'),
    ];
    expect(timelineByDay(samples, '2026-10-14')).toEqual([
      { start: '09:00', app: 'Xcode' },
      { start: '09:01', app: 'Notes' },
      { start: '09:02', app: 'Notes' },
      { start: '09:03', app: 'Xcode' },
    ]);
  });

  it('filters out samples from other local days', () => {
    const samples = [sample(T_OTHER_DAY, 'Xcode'), sample(T_0900, 'Safari')];
    expect(timelineByDay(samples, '2026-10-14')).toEqual([{ start: '09:00', app: 'Safari' }]);
    expect(timelineByDay(samples, '2026-10-13')).toEqual([{ start: '09:00', app: 'Xcode' }]);
  });

  it('counts a long stretch in one app, and stops when the person leaves', () => {
    const start = new Date(2026, 9, 14, 9, 0).getTime();
    const stretch = Array.from({ length: 12 }, (_, i) => sample(start + i * ACTIVITY_REPEAT_MS, 'Xcode'));
    const left = sample(start + 60 * 60_000, '');
    const back = sample(start + 90 * 60_000, 'Safari');
    const usage = usageByApp([...stretch, left, back, sample(back.t + 60_000, '')], '2026-10-14');
    expect(usage).toEqual([{ app: 'Xcode', minutes: 60 }, { app: 'Safari', minutes: 1 }]);
  });

  it('does not guess when the tracker was not running', () => {
    const start = new Date(2026, 9, 14, 9, 0).getTime();
    // Data from older versions: only the switches were saved.
    const usage = usageByApp([sample(start, 'Xcode'), sample(start + 3 * 3_600_000, 'Safari')], '2026-10-14');
    expect(usage).toEqual([{ app: 'Safari', minutes: 1 }, { app: 'Xcode', minutes: 1 }]);
  });

  it('counts the app in front up to now, and splits time at midnight', () => {
    const late = new Date(2026, 9, 14, 23, 58).getTime();
    const samples = [sample(late, 'Xcode')];
    const now = late + 4 * 60_000;
    expect(timelineByDay(samples, '2026-10-14', now)).toHaveLength(2);
    expect(timelineByDay(samples, '2026-10-15', now).map(b => b.start)).toEqual(['00:00', '00:01']);
  });

  it('returns an empty timeline without samples', () => {
    expect(timelineByDay([], '2026-10-14')).toEqual([]);
  });
});

describe('usageByApp', () => {
  it('sums deduped minutes per app sorted desc', () => {
    const samples = [
      sample(T_0900, 'Safari'),
      sample(T_0900_LATE, 'Xcode'),
      sample(T_0901, 'Xcode'),
      sample(T_0903, 'Safari'),
      sample(T_OTHER_DAY, 'Safari'),
    ];
    expect(usageByApp(samples, '2026-10-14')).toEqual([
      { app: 'Xcode', minutes: 3 },
      { app: 'Safari', minutes: 1 },
    ]);
  });

  it('returns an empty list for a day without samples', () => {
    expect(usageByApp([sample(T_0900, 'Xcode')], '2026-10-15')).toEqual([]);
  });
});

describe('attributeApp', () => {
  const modes = [mode('m-deep', 'Deep Work'), mode('m-mail', 'Email')];

  it('matches a mode name case-insensitively', () => {
    expect(attributeApp('deep work timer', [task('t1')], modes)).toEqual({ modeId: 'm-deep' });
    expect(attributeApp('Xcode', [task('t1', { title: 'Write Xcode notes' })], modes)).toEqual({
      taskId: 't1',
    });
  });

  it('matches when the app name is contained in the mode name', () => {
    expect(attributeApp('Mail', [], [mode('m-client', 'FastMail Client')])).toEqual({
      modeId: 'm-client',
    });
  });

  it('ignores substring matches shorter than 4 chars', () => {
    expect(attributeApp('Go', [], [mode('m-go', 'Go write code')])).toEqual({});
    expect(attributeApp('A', [], [mode('m-a', 'A')])).toEqual({});
  });

  it('attributes to the task sharing the most significant title words', () => {
    const tasks = [
      task('t-chem', { title: 'Write chemistry lab report', order: 0 }),
      task('t-math', { title: 'Study math', order: 1 }),
    ];
    expect(attributeApp('Chemistry Notes', tasks, [])).toEqual({ taskId: 't-chem' });
    expect(attributeApp('CHEMISTRY', tasks, [])).toEqual({ taskId: 't-chem' });
  });

  it('prefers modes over task titles', () => {
    const tasks = [task('t-deep', { title: 'Deep work planning', order: 0 })];
    expect(attributeApp('Deep Work', tasks, modes)).toEqual({ modeId: 'm-deep' });
  });

  it('breaks task ties by lowest order and skips completed tasks', () => {
    const tasks = [
      task('t-done', { title: 'Read chemistry notes', order: 0, completed: true }),
      task('t-b', { title: 'Read chemistry notes', order: 5 }),
      task('t-a', { title: 'Read chemistry notes', order: 2 }),
    ];
    expect(attributeApp('Chemistry reader', tasks, [])).toEqual({ taskId: 't-a' });
  });

  it('returns {} when nothing matches', () => {
    expect(attributeApp('Solitaire', [task('t1', { title: 'Study math' })], modes)).toEqual({});
    expect(attributeApp('Anything', [], [])).toEqual({});
  });

  it('ignores short title words', () => {
    const tasks = [task('t1', { title: 'Do the run', order: 0 })];
    expect(attributeApp('The Runner', tasks, [])).toEqual({});
  });
});

describe('unnamed macOS apps', () => {
  it('ignores the AppleScript null instead of treating it as an app', () => {
    expect(parseMacAppName('missing value\n')).toBeNull();
    expect(parseMacAppName('\n')).toBeNull();
    expect(parseMacAppName('Google Chrome\n')).toBe('Google Chrome');
  });

  it('drops entries saved by older versions and keeps real apps', () => {
    const now = Date.now();
    const data = normalizeData({
      activitySamples: [sample(now - 2000, 'missing value'), sample(now - 1000, 'Finder')],
    } as unknown as ControlAppData);
    expect(data.activitySamples).toEqual([sample(now - 1000, 'Finder')]);
  });
});

describe('ActivityTracker', () => {
  // Real readings come from the operating system, so the tests hand them in.
  let tracker: ActivityTracker;
  let points: string[];
  beforeEach(() => {
    vi.useFakeTimers();
    tracker = new ActivityTracker();
    vi.spyOn(tracker as unknown as { sampleMac(): Promise<void> }, 'sampleMac')
      .mockImplementation(async () => {});
    vi.spyOn(tracker as unknown as { startWindowsStream(): void }, 'startWindowsStream').mockImplementation(() => {});
    points = [];
    tracker.setListener(point => points.push(point.app));
  });
  afterEach(() => { tracker.stop(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it('repeats the same app so a long stretch is not mistaken for a gap', () => {
    tracker.start();
    tracker.observe('Xcode');
    tracker.observe('Xcode');
    expect(points).toEqual(['Xcode']);
    vi.advanceTimersByTime(ACTIVITY_REPEAT_MS);
    expect(points).toEqual(['Xcode', 'Xcode']);
  });

  it('ends the time when the person leaves and resumes when they return', () => {
    let away = false;
    tracker.setAwayCheck(() => away);
    tracker.start();
    tracker.observe('Xcode');
    away = true;
    vi.advanceTimersByTime(10 * 60_000);
    tracker.observe('Safari');
    expect(points).toEqual(['Xcode', '']);
    away = false;
    vi.advanceTimersByTime(30_000);
    expect(points).toEqual(['Xcode', '', 'Safari']);
  });

  it('ends the time at once on lock or sleep', () => {
    tracker.start();
    tracker.observe('Xcode');
    tracker.pause();
    tracker.pause();
    expect(points).toEqual(['Xcode', '']);
  });

  it('records nothing after it is turned off, even from a reading already under way', () => {
    tracker.start();
    tracker.observe('Xcode');
    tracker.stop();
    tracker.observe('Safari');
    vi.advanceTimersByTime(3_600_000);
    expect(points).toEqual(['Xcode', '']);
  });
});

it('keeps the marks for time away when data is loaded', () => {
  const now = Date.now();
  const samples = [sample(now - 2000, 'Finder'), sample(now - 1000, '')];
  expect(normalizeData({ activitySamples: samples } as unknown as ControlAppData).activitySamples).toEqual(samples);
});
