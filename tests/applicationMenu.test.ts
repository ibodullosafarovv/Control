import type { MenuItemConstructorOptions } from 'electron';
import { expect, it, vi } from 'vitest';
import { menuTemplate, type MenuState } from '../services/electron/applicationMenu';

type Item = MenuItemConstructorOptions & { submenu?: Item[] };
const send = vi.fn();
const build = (mac: boolean, state: Partial<MenuState> = {}) =>
  menuTemplate({ language: 'en', session: 'none', ...state }, { mac, appName: 'Control', send, quit: vi.fn(), feedback: vi.fn() }) as Item[];
const all = (menu: Item[]): Item[] => menu.flatMap(item => [item, ...all(item.submenu ?? [])]);

it('gives every command its own shortcut on both systems', () => {
  for (const mac of [true, false]) {
    const keys = all(build(mac)).flatMap(item => item.accelerator ?? []);
    expect(new Set(keys).size).toBe(keys.length);
    // The quick note shortcut works in every app.
    expect(keys).not.toContain('Shift+CommandOrControl+N');
  }
});

it('sends the command that was chosen', () => {
  const item = all(build(true)).find(entry => entry.id === 'planDay')!;
  item.click!({} as never, undefined, {} as never);
  expect(send).toHaveBeenCalledWith('planDay');
});

it('names the timer command after what it will do', () => {
  const label = (session: MenuState['session']) => all(build(true, { session })).find(item => item.id === 'startOrPause')!.label;
  expect([label('none'), label('running'), label('paused')]).toEqual(['Start Focus', 'Pause', 'Resume']);
});

it('keeps Settings and Quit in reach on Windows and speaks Russian', () => {
  const windows = build(false, { language: 'ru' });
  expect(windows.map(menu => menu.label)).toEqual(['Файл', 'Правка', 'Вид', 'День', 'Окно', 'Справка']);
  expect(windows[0].submenu!.map(item => item.id)).toEqual(expect.arrayContaining(['settings', 'quit']));
  expect(all(windows).filter(item => item.type !== 'separator' && /[a-z]/i.test(item.label ?? '').valueOf()).map(item => item.label)).toEqual(['Завершить Control']);
});
