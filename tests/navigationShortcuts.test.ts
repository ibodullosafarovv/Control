import { describe, expect, it } from 'vitest';
import { navigation, shortcutForTab, tabForShortcut } from '../src/desktop/components/navigation';

describe('navigation shortcuts', () => {
  it('maps number keys to the header section order', () => {
    expect(navigation.map(({ id }, index) => tabForShortcut(String(index + 1))))
      .toEqual(navigation.map(({ id }) => id));
    expect(tabForShortcut('6')).toBe('settings');
  });

  it('ignores keys that do not select a section', () => {
    expect(['0', '7', 'a', '', '10'].map(tabForShortcut))
      .toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it('provides matching badges for the same sections', () => {
    expect(navigation.map(({ id }) => shortcutForTab(id))).toEqual(['1', '2', '3', '4', '5']);
    expect(shortcutForTab('settings')).toBe('6');
    expect(shortcutForTab('modes')).toBeUndefined();
  });
});
