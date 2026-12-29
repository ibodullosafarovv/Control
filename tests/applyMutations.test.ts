import { describe, expect, it } from 'vitest';
import { applyMutationsToData, countMutationTargets } from '../src/desktop/services/googleSync';
import {
  DayPlan,
  ControlAppData,
  GoogleApplyMutations,
  ScheduleBlock,
  UserSettings,
} from '../src/desktop/types';

function makeBlock(id: string, date: string, startTime = '09:00'): ScheduleBlock {
  return {
    id,
    date,
    startTime,
    endTime: '10:00',
    modeId: 'mode-deep',
    modeName: 'Deep Work',
    modeIcon: 'target',
    modeColor: '#38bdf8',
    workDuration: 50,
    breakDuration: 10,
    cycles: 3,
    status: 'approved',
  };
}

function makePlan(date: string, blocks: ScheduleBlock[]): DayPlan {
  return {
    date,
    goals: [{ modeId: 'mode-deep', targetMinutes: 120 }],
    timeWindows: [],
    blocks,
    isApproved: true,
    updatedAt: '2026-10-01T00:00:00.000Z',
  };
}

function makeData(plans: Record<string, DayPlan>): ControlAppData {
  return {
    modes: [],
    sessions: [],
    tasks: [],
    activeSession: null,
    settings: {
      theme: 'dark',
      soundEnabled: true,
      soundVolume: 0.5,
      launchAtLogin: false,
      autoStartBreaks: true,
      autoStartWork: true,
      defaultModeId: 'mode-deep',
      blockingEnabled: false,
      blockingStrategy: 'none',
      googleCalendar: { connected: false, calendarId: 'primary' },
      minimalModeOnControl: false,
    } as UserSettings,
    plans,
  };
}

function mutations(partial: Partial<GoogleApplyMutations>): GoogleApplyMutations {
  return { requestId: 'req-1', upserts: [], removals: [], ...partial };
}

describe('applyMutationsToData', () => {
  it('returns the same reference when there is nothing to apply', () => {
    const data = makeData({});
    expect(applyMutationsToData(data, mutations({}))).toBe(data);
  });

  it('inserts a new block into the target plan, sorted by start time', () => {
    const data = makeData({
      '2026-10-09': makePlan('2026-10-09', [
        makeBlock('a', '2026-10-09', '08:00'),
        makeBlock('c', '2026-10-09', '12:00'),
      ]),
    });
    const next = applyMutationsToData(
      data,
      mutations({ upserts: [{ localId: 'b', date: '2026-10-09', block: makeBlock('b', '2026-10-09', '10:00') }] })
    );
    expect(next).not.toBe(data);
    expect(next.plans['2026-10-09'].blocks.map((b) => b.id)).toEqual(['a', 'b', 'c']);
    // Untouched plans keep their reference; goals are never touched.
    expect(next.plans['2026-10-09'].goals).toEqual(data.plans['2026-10-09'].goals);
  });

  it('creates the target plan when it does not exist', () => {
    const data = makeData({});
    const next = applyMutationsToData(
      data,
      mutations({ upserts: [{ localId: 'b', date: '2026-10-10', block: makeBlock('b', '2026-10-10') }] })
    );
    expect(next.plans['2026-10-10'].blocks.map((b) => b.id)).toEqual(['b']);
    expect(next.plans['2026-10-10'].date).toBe('2026-10-10');
  });

  it('replaces a same-date block in place', () => {
    const data = makeData({
      '2026-10-09': makePlan('2026-10-09', [
        makeBlock('a', '2026-10-09', '08:00'),
        makeBlock('b', '2026-10-09', '10:00'),
      ]),
    });
    const updated = { ...makeBlock('b', '2026-10-09', '10:00'), modeName: 'Renamed' };
    const next = applyMutationsToData(
      data,
      mutations({ upserts: [{ localId: 'b', date: '2026-10-09', block: updated }] })
    );
    expect(next.plans['2026-10-09'].blocks.map((b) => b.id)).toEqual(['a', 'b']);
    expect(next.plans['2026-10-09'].blocks[1].modeName).toBe('Renamed');
  });

  it('moves a block to a different date (drop + insert)', () => {
    const data = makeData({
      '2026-10-09': makePlan('2026-10-09', [makeBlock('b', '2026-10-09', '10:00')]),
      '2026-10-10': makePlan('2026-10-10', [makeBlock('z', '2026-10-10', '08:00')]),
    });
    const moved = { ...makeBlock('b', '2026-10-10', '09:00') };
    const next = applyMutationsToData(
      data,
      mutations({ upserts: [{ localId: 'b', date: '2026-10-10', block: moved }] })
    );
    expect(next.plans['2026-10-09'].blocks).toEqual([]);
    expect(next.plans['2026-10-10'].blocks.map((b) => b.id)).toEqual(['z', 'b']);
    expect(next.plans['2026-10-10'].blocks[1].date).toBe('2026-10-10');
  });

  it('removes blocks wherever they live', () => {
    const data = makeData({
      '2026-10-09': makePlan('2026-10-09', [makeBlock('a', '2026-10-09'), makeBlock('b', '2026-10-09')]),
      '2026-10-10': makePlan('2026-10-10', [makeBlock('b', '2026-10-10')]),
    });
    const next = applyMutationsToData(
      data,
      mutations({ removals: [{ localId: 'b', date: '2026-10-09' }] })
    );
    expect(next.plans['2026-10-09'].blocks.map((b) => b.id)).toEqual(['a']);
    expect(next.plans['2026-10-10'].blocks).toEqual([]);
  });

  it('keeps a local deletion made while a Google update is in flight', () => {
    const date = '2026-10-09';
    const next = applyMutationsToData(makeData({ [date]: makePlan(date, []) }), mutations({
      upserts: [{ localId: 'deleted', date, block: makeBlock('deleted', date), expectedExisting: true }],
    }));
    expect(next.plans[date].blocks).toEqual([]);
  });

  it('is immutable: input plans are not mutated', () => {
    const plan = makePlan('2026-10-09', [makeBlock('a', '2026-10-09')]);
    const data = makeData({ '2026-10-09': plan });
    applyMutationsToData(
      data,
      mutations({
        upserts: [{ localId: 'n', date: '2026-10-09', block: makeBlock('n', '2026-10-09') }],
        removals: [{ localId: 'a' }],
      })
    );
    expect(plan.blocks.map((b) => b.id)).toEqual(['a']);
  });
});

describe('countMutationTargets', () => {
  it('counts upserts plus removals', () => {
    expect(
      countMutationTargets(
        mutations({
          upserts: [
            { localId: 'a', date: 'd', block: makeBlock('a', 'd') },
            { localId: 'b', date: 'd', block: makeBlock('b', 'd') },
          ],
          removals: [{ localId: 'c' }],
        })
      )
    ).toBe(3);
    expect(countMutationTargets(mutations({}))).toBe(0);
  });
});

describe('a change from Google that meets an edit made during the sync', () => {
  const day = '2026-10-09', next = '2026-10-10';
  const read = makeBlock('b1', day);
  const apply = (now: ScheduleBlock, incoming: Partial<ScheduleBlock>, date = day) => {
    const plans = applyMutationsToData(makeData({ [now.date]: makePlan(now.date, [now]) }), mutations({
      upserts: [{ localId: 'b1', date, block: { ...read, ...incoming, date }, expectedExisting: true, expected: read }],
    })).plans;
    const found = Object.entries(plans).flatMap(([planDate, plan]) => plan.blocks.map(block => ({ planDate, block })));
    expect(found).toHaveLength(1);
    return found[0];
  };

  it('keeps both when they touch different things', () => {
    const { block } = apply({ ...read, description: 'Bring the book' }, { startTime: '15:00', endTime: '16:00' });
    expect(block).toMatchObject({ description: 'Bring the book', startTime: '15:00', endTime: '16:00' });
  });

  it('keeps the new time chosen here whole, and still takes the new name', () => {
    const { block } = apply({ ...read, endTime: '11:30' }, { startTime: '15:00', endTime: '16:00', modeName: 'Renamed' });
    expect(block).toMatchObject({ startTime: '09:00', endTime: '11:30', modeName: 'Renamed' });
  });

  it('keeps the day chosen here, and follows Google to another day otherwise', () => {
    expect(apply({ ...read, date: next }, { startTime: '15:00', endTime: '16:00' })).toMatchObject({ planDate: next, block: { startTime: '09:00' } });
    expect(apply(read, {}, next).planDate).toBe(next);
  });

  it('keeps something cleared here cleared', () => {
    const before = { ...read, description: 'Old' };
    const { blocks } = applyMutationsToData(makeData({ [day]: makePlan(day, [read]) }), mutations({
      upserts: [{ localId: 'b1', date: day, block: { ...before, startTime: '08:00' }, expected: before }],
    })).plans[day];
    expect(blocks[0].description).toBeUndefined();
    expect(blocks[0].startTime).toBe('08:00');
  });
});
