import { describe, expect, it } from 'vitest';
import { endsTooEarly } from '../src/desktop/features/planner/eventTimes';
import { noteDraftToKeep } from '../src/desktop/services/notes';

describe('leaving the note editor', () => {
  it('keeps what was typed or refiled', () => {
    expect(noteDraftToKeep({ content: 'New', folderId: '' })).toBe(true);
    expect(noteDraftToKeep({ content: 'Changed', folderId: '' }, { content: 'Old' })).toBe(true);
    expect(noteDraftToKeep({ content: 'Old', folderId: 'f' }, { content: 'Old' })).toBe(true);
  });

  it('saves nothing for an untouched or emptied note', () => {
    expect(noteDraftToKeep({ content: '  ', folderId: '' })).toBe(false);
    expect(noteDraftToKeep({ content: 'Old', folderId: '' }, { content: 'Old' })).toBe(false);
    expect(noteDraftToKeep({ content: '', folderId: '' }, { content: 'Old' })).toBe(false);
  });
});

describe('event times', () => {
  const at = (startTime: string, endTime: string, allDay?: boolean) => ({ startTime, endTime, allDay });

  it('refuses an end at or before the start', () => {
    expect(endsTooEarly(at('10:00', '09:00'))).toBe(true);
    expect(endsTooEarly(at('10:00', '10:00'))).toBe(true);
    expect(endsTooEarly(at('10:00', '10:01'))).toBe(false);
    expect(endsTooEarly(at('10:00', '09:00', true))).toBe(false);
  });

  it('lets an event without a length from Google be renamed but not moved wrongly', () => {
    expect(endsTooEarly(at('10:00', '10:00'), at('10:00', '10:00'))).toBe(false);
    expect(endsTooEarly(at('11:00', '10:00'), at('10:00', '10:00'))).toBe(true);
  });
});
