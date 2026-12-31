import { describe, expect, it } from 'vitest';
import { migrateLegacyFieldNames } from '../src/desktop/services/legacyFields';
import { controlAppData } from '../services/electron/ipcModels';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import { isRecentRequest, noteLinkQuestion, sessionLinkQuestion } from '../src/desktop/services/linkRequests';
import { blockingLocked, modeFor, NO_MODE, startRules } from '../src/desktop/services/sessionRules';
import { buildSessionBlockingRequest } from '../src/desktop/features/session/sessionBlocking';
import { resolveSessionBlocking } from '../services/electron/sessionBlocking';
import type { ActiveSessionState, CompanionCommand, FocusStrictness, StudyMode } from '../src/desktop/types';

const mode = (id: string, extra: Partial<StudyMode> = {}): StudyMode =>
  ({ ...NO_MODE, id, name: id, blockingStrategy: 'hosts', blocklist: ['x.com'], ...extra }) as StudyMode;
const study = mode('study');
const fallback = mode('default');
const start = (over: Partial<Parameters<typeof startRules>[0]>) => startRules({ mode: study, blockingEnabled: true, ...over });

describe('a task without a mode', () => {
  it('runs without blocking, while a deleted mode still falls back to the default', () => {
    expect(modeFor([undefined], [study, fallback], fallback)).toBe(NO_MODE);
    expect(modeFor(['', undefined], [study, fallback], fallback)).toBe(NO_MODE);
    expect(modeFor(['', 'study'], [study, fallback], fallback)).toBe(study);
    expect(modeFor(['deleted'], [study, fallback], fallback)).toBe(fallback);
  });

  it.each(['open', 'guarded', 'locked'] as const)('blocks nothing at %s, but keeps that rule for ending', setting => {
    const rules = start({ mode: NO_MODE, setting, mustBlock: true });
    expect(rules).toMatchObject({ strictness: setting, blockingRequired: false, blockingOverride: false });
    const session = { id: 's', phase: 'work', blocklist: ['x.com'], blockedApps: [], blockingStrategy: 'hosts', ...rules } as unknown as ActiveSessionState;
    expect(resolveSessionBlocking(buildSessionBlockingRequest(session, true)).active).toBe(false);
  });
});

describe('one strictness setting', () => {
  it('applies the same everywhere and defaults to guarded', () => {
    expect(start({}).strictness).toBe('guarded');
    for (const setting of ['open', 'guarded', 'locked'] as FocusStrictness[]) expect(start({ setting }).strictness).toBe(setting);
  });

  it('never locks a session the Planner started on its own', () => {
    for (const setting of ['guarded', 'locked'] as FocusStrictness[]) {
      expect(start({ setting, automatic: true })).toMatchObject({ strictness: undefined, blockingRequired: false });
    }
    expect(start({ setting: 'open', automatic: true }).strictness).toBe('open');
  });

  it('demands blocking only when there is something to block, except on Focus', () => {
    expect(start({ setting: 'locked' })).toMatchObject({ blockingRequired: true, blockingOverride: true });
    expect(start({ setting: 'open' })).toMatchObject({ blockingRequired: false, blockingOverride: undefined });
    for (const nothing of [{ blockingEnabled: false }, { mode: mode('empty', { blocklist: [] }) }, { mode: mode('off', { blockingStrategy: 'none' }) }, { blockingOverride: false }]) {
      expect(start({ setting: 'locked', ...nothing }).blockingRequired).toBe(false);
      expect(start({ setting: 'locked', mustBlock: true, ...nothing }).blockingRequired).toBe(true);
    }
  });

  it('keeps sites blocked in breaks only when locked', () => {
    expect(['open', 'guarded', 'locked'].map(setting => start({ setting: setting as FocusStrictness }).allowBreakWebsites)).toEqual([true, true, false]);
    expect(start({ mode: mode('m', { allowBreakWebsites: false }) }).allowBreakWebsites).toBe(false);
  });

  it('lets blocking be changed only when it was not required', () => {
    const session = (setting: FocusStrictness, extra = {}) => ({ ...start({ setting, ...extra }) }) as unknown as ActiveSessionState;
    expect(blockingLocked(session('guarded'))).toBe(true);
    expect(blockingLocked(session('open', { blockingOverride: true }))).toBe(false);
    expect(blockingLocked(session('locked', { mode: NO_MODE }))).toBe(false);
    expect(blockingLocked(null)).toBe(false);
  });

  it('turns the old Strict level into Locked, which ended sessions the same way', () => {
    const data = structuredClone(INITIAL_APP_DATA) as unknown as { settings: { sessionStrictness?: string }; activeSession: unknown };
    data.settings.sessionStrictness = 'strict';
    data.activeSession = { strictness: 'strict' };
    expect(controlAppData({ ...data, activeSession: null })).toBe(false);
    migrateLegacyFieldNames(data);
    expect(data.settings.sessionStrictness).toBe('locked');
    expect(data.activeSession).toEqual({ strictness: 'locked' });
    expect(controlAppData({ ...data, activeSession: null })).toBe(true);
  });

  it('is saved with the settings', () => {
    const data = structuredClone(INITIAL_APP_DATA);
    data.settings.sessionStrictness = 'locked';
    expect(controlAppData(data)).toBe(true);
    data.settings.sessionStrictness = 'extreme' as never;
    expect(controlAppData(data)).toBe(false);
  });
});

describe('links', () => {
  const now = Date.parse('2026-12-28T12:00:00.000Z');
  it('ignores requests older than two minutes, from the future or without a date', () => {
    expect(isRecentRequest('2026-12-28T11:58:30.000Z', now)).toBe(true);
    for (const at of ['2026-12-28T11:57:59.000Z', '2026-10-28T12:00:00.000Z', '2026-12-28T13:00:00.000Z', 'soon']) expect(isRecentRequest(at, now)).toBe(false);
  });

  it('shows the mode and task on one line each, so a link cannot fake the question', () => {
    const text = sessionLinkQuestion('Deep work', 'Read\n\nStart it? Yes');
    expect(text).toContain('Mode: Deep work');
    expect(text).toContain('New task: “Read Start it? Yes”');
    expect(sessionLinkQuestion('Deep work', ' ')).not.toContain('New task');
    expect(sessionLinkQuestion('Deep work', 'x'.repeat(5000)).length).toBeLessThan(400);
  });

  it('says what happens to a note', () => {
    const notes = [{ id: 'n1', content: 'old words', createdAt: '', updatedAt: '' }];
    const command = (action: CompanionCommand['action'], note: CompanionCommand['note']) => ({ version: 1, id: 'c', createdAt: '', action, note }) as CompanionCommand;
    expect(noteLinkQuestion(command('note.upsert', { content: 'new words' }), notes)).toMatch(/add a note[^]*new words/);
    expect(noteLinkQuestion(command('note.upsert', { id: 'n1', content: 'new words' }), notes)).toMatch(/replace[^]*old words[^]*new words/);
    expect(noteLinkQuestion(command('note.delete', { id: 'n1' }), notes)).toMatch(/delete[^]*old words/);
    expect(noteLinkQuestion(command('note.delete', { id: 'gone' }), notes)).toBeUndefined();
  });
});
