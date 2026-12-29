import { describe, expect, it } from 'vitest';
import { GoogleApiError } from '../services/electron/google/api';
import { localDateTime } from '../services/electron/google/mapping';
import { SyncEngine } from '../services/electron/google/syncEngine';
import { emptySyncState, type GoogleEventPatch, type GoogleEventResource, type SyncState } from '../services/electron/google/types';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import { applyMutationsToData } from '../src/desktop/services/googleSync';
import type { ControlAppData, ScheduleBlock } from '../src/desktop/types';

const WEDNESDAY = '2026-10-07';
const block = (id: string, date: string): ScheduleBlock => ({
  id, kind: 'event', date, startTime: '09:00', endTime: '10:00', modeId: '', modeName: 'Meeting', modeIcon: '', modeColor: '#38bdf8',
  workDuration: 0, breakDuration: 0, cycles: 1, status: 'approved',
});
const event = (id: string, date: string, start: string, end: string, extra: Partial<GoogleEventResource> = {}, endDate = date): GoogleEventResource => ({
  id, etag: `"${id}"`, status: 'confirmed', summary: 'Meeting',
  start: { dateTime: localDateTime(date, start).toISOString() }, end: { dateTime: localDateTime(endDate, end).toISOString() }, ...extra,
});

/** Control and a small Google Calendar that remembers its events. */
function world(blocks: ScheduleBlock[] = []) {
  let data: ControlAppData = { ...structuredClone(INITIAL_APP_DATA), plans: {} };
  for (const item of blocks) data.plans[item.date] = { date: item.date, goals: [], timeWindows: [], blocks: [item], isApproved: true, updatedAt: '' };
  let state: SyncState = { ...emptySyncState(), connectedAt: '2026-10-01T00:00:00.000Z', targetCalendarId: 'primary' };
  const events = new Map<string, GoogleEventResource>();
  let changed: GoogleEventResource[] = [];
  let count = 0;
  const put = (item: GoogleEventResource) => { events.set(item.id, item); changed.push(item); return item; };
  const get = (id: string) => {
    const found = events.get(id);
    if (!found) throw new GoogleApiError('missing', 404, 'not_found');
    return found;
  };
  // Like Google: a patch keeps what it leaves out, null clears, and a time is either a date or a dateTime.
  const merge = (old: GoogleEventResource['start'], patch: GoogleEventPatch['start']) => {
    const time = Object.fromEntries(Object.entries({ ...old, ...patch }).filter(([, value]) => value !== null));
    if (time.date && time.dateTime) throw new GoogleApiError('Invalid start time.', 400, 'permanent');
    return time;
  };
  const patchEvent = async (_calendar: string, id: string, { start, end, ...body }: GoogleEventPatch) => {
    const old = get(id);
    return put({ ...old, ...body, start: merge(old.start, start), end: merge(old.end, end), etag: `"${++count}"` });
  };
  const api = {
    listCalendars: async () => [], getUserEmail: async () => '',
    getEvent: async (_calendar: string, id: string) => get(id),
    findEventByControlBlockId: async (_calendar: string, id: string) =>
      [...events.values()].find(item => item.status !== 'cancelled' && item.extendedProperties?.private?.controlBlockId === id) ?? null,
    insertEvent: async (_calendar: string, body: Partial<GoogleEventResource>) => put({ status: 'confirmed', ...body, id: `g${++count}` }),
    patchEvent,
    deleteEvent: async (_calendar: string, id: string) => { put({ ...get(id), status: 'cancelled' }); },
    listEvents: async (_calendar: string, query: { syncToken?: string; timeMin?: string; timeMax?: string }) => {
      const items = query.syncToken ? changed : [...events.values()].filter(item =>
        item.start!.dateTime! < query.timeMax! && item.end!.dateTime! > query.timeMin!);
      changed = [];
      return { items, nextSyncToken: 'token' };
    },
  };
  const engine = new SyncEngine({
    stateStore: { load: () => state, save: next => { state = structuredClone(next); return true; } },
    localData: {
      getPlans: () => structuredClone(data.plans), getTaskCalendarDeletions: () => [],
      apply: async changes => { data = applyMutationsToData(data, changes); return { success: true }; },
    },
    api, logger: { info() {}, warn() {}, error() {} }, now: () => localDateTime(WEDNESDAY, '12:00').getTime(),
    sleep: async () => undefined, timeZone: 'UTC', getDefaultMode: () => null,
  });
  return {
    api, events, put, get,
    sync: (full = false) => engine.syncOnce({ full }),
    shown: () => Object.entries(data.plans).flatMap(([date, plan]) => plan.blocks.map(item => `${date.slice(8)} ${item.startTime} ${item.id}`)).sort(),
    edit: (id: string, change: Partial<ScheduleBlock> | null) => {
      data = structuredClone(data);
      for (const plan of Object.values(data.plans)) plan.blocks = plan.blocks.flatMap(item => item.id !== id ? [item] : change ? [{ ...item, ...change }] : []);
    },
    live: () => [...events.values()].filter(item => item.status !== 'cancelled').map(item => item.id).sort(),
  };
}

it.each([false, true])('an event moved to another week in Google leaves its old day (full sync: %s)', async full => {
  const w = world();
  w.put(event('m', '2026-10-08', '14:00', '15:00'));
  await w.sync();
  w.put(event('m', '2026-10-13', '16:00', '17:00'));
  await w.sync(full);
  expect(w.shown()).toEqual(['13 16:00 gcal-m']);
});

it('switching an event to all day and back reaches Google', async () => {
  const w = world([block('b', WEDNESDAY)]);
  await w.sync();
  w.edit('b', { allDay: true, startTime: '00:00', endTime: '23:59' });
  expect(await w.sync()).toMatchObject({ success: true, updated: 1 });
  expect(w.get('g1')).toMatchObject({ start: { date: WEDNESDAY }, end: { date: '2026-10-08' } });
  w.edit('b', { allDay: undefined, startTime: '09:00', endTime: '10:00', googleStart: undefined, googleEnd: undefined });
  expect(await w.sync()).toMatchObject({ success: true, updated: 1 });
  expect(w.get('g1').start).toEqual({ dateTime: localDateTime(WEDNESDAY, '09:00').toISOString(), timeZone: 'UTC' });
});

it('one event that may not be edited does not stop the others', async () => {
  const w = world();
  w.put(event('theirs', WEDNESDAY, '09:00', '10:00'));
  w.put(event('mine', WEDNESDAY, '11:00', '12:00'));
  await w.sync();
  const patch = w.api.patchEvent;
  w.api.patchEvent = async (calendar, id, body) => {
    if (id === 'theirs') throw new GoogleApiError('Only the organizer can change this.', 403, 'permanent');
    return patch(calendar, id, body);
  };
  w.edit('gcal-theirs', { startTime: '08:00' });
  w.edit('gcal-mine', { startTime: '10:30' });
  w.put(event('new', '2026-10-09', '09:00', '10:00'));
  expect(await w.sync()).toMatchObject({ success: false, updated: 1, imported: 1 });
});

describe('a Control event that starts repeating in Google', () => {
  const days = ['07', '08', '09'];
  const repeating = async (order = days, originalCancelled: 'first' | 'last' | 'no' = 'no') => {
    const w = world([block('b', WEDNESDAY)]);
    await w.sync();
    const original = w.get('g1');
    w.events.delete('g1');
    const cancel = () => { w.put({ ...original, status: 'cancelled' }); };
    if (originalCancelled === 'first') cancel();
    for (const day of order) {
      w.put({ ...original, ...event(`g1_${day}`, `2026-10-${day}`, '09:00', '10:00'), recurringEventId: 'g1' });
    }
    if (originalCancelled === 'last') cancel();
    await w.sync();
    return { w, original };
  };
  const all = ['07 09:00 b', '08 09:00 gcal-g1_08', '09 09:00 gcal-g1_09'];

  it.each([['07,08,09', 'no'], ['09,08,07', 'first'], ['08,07,09', 'last']] as const)('shows every repeat once (order %s, original cancelled: %s)', async (order, cancelled) => {
    const { w } = await repeating(order.split(','), cancelled);
    expect(w.shown()).toEqual(all);
    await w.sync();
    await w.sync(true);
    expect(w.shown()).toEqual(all);
  });

  it('changes and deletes only the repeat that was changed', async () => {
    const { w } = await repeating();
    w.edit('gcal-g1_08', null);
    w.edit('b', { startTime: '08:00' });
    await w.sync();
    await w.sync(true);
    expect(w.live()).toEqual(['g1_07', 'g1_09']);
    expect(w.shown()).toEqual(['07 08:00 b', '09 09:00 gcal-g1_09']);
    expect(w.get('g1_09').start).toEqual({ dateTime: localDateTime('2026-10-09', '09:00').toISOString() });
  });

  it('becomes one event again', async () => {
    const { w, original } = await repeating();
    for (const day of days) w.put({ ...w.get(`g1_${day}`), status: 'cancelled' });
    w.put({ ...original, ...event('g1', WEDNESDAY, '13:00', '14:00') });
    await w.sync();
    expect(w.shown()).toEqual(['07 13:00 b']);
  });
});

it('a new end after midnight in Google is not undone by the next edit', async () => {
  const w = world();
  w.put(event('n', WEDNESDAY, '22:00', '02:00', {}, '2026-10-08'));
  await w.sync();
  w.put(event('n', WEDNESDAY, '22:00', '06:00', {}, '2026-10-08'));
  await w.sync();
  w.edit('gcal-n', { modeName: 'Night shift' });
  await w.sync();
  expect(w.get('n')).toMatchObject({ summary: 'Night shift', end: { dateTime: localDateTime('2026-10-08', '06:00').toISOString() } });
});
