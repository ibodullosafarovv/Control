import type { MenuItemConstructorOptions } from 'electron';
import russian from '../../src/desktop/ru';
import type { MenuCommand } from '../../src/desktop/types/menu';

export interface MenuState {
  language: 'en' | 'ru';
  session: 'none' | 'running' | 'paused';
}

interface MenuActions {
  mac: boolean;
  appName: string;
  send: (command: MenuCommand) => void;
  quit: () => void;
  feedback: () => void;
}

/** The menu bar. Windows keeps it hidden until Alt is pressed, and its shortcuts work either way. */
export function menuTemplate({ language, session }: MenuState, { mac, appName, send, quit, feedback }: MenuActions): MenuItemConstructorOptions[] {
  const say = (label: keyof typeof russian): string => language === 'ru' ? russian[label] : label;
  const separator = { type: 'separator' } as const;
  const command = (label: keyof typeof russian, id: MenuCommand, accelerator?: string): MenuItemConstructorOptions =>
    ({ id, label: say(label), accelerator, click: () => send(id) });
  const system = (label: keyof typeof russian, role: MenuItemConstructorOptions['role']): MenuItemConstructorOptions =>
    ({ label: say(label), role });
  const settings = command('Settings…', 'settings', 'CommandOrControl+,');
  const exit: MenuItemConstructorOptions = { id: 'quit', label: say('Quit Control'), accelerator: 'CommandOrControl+Q', click: quit };

  return [
    ...(mac ? [{
      label: appName,
      submenu: [
        system('About Control', 'about'), separator,
        settings, separator,
        system('Services', 'services'), separator,
        system('Hide Control', 'hide'), system('Hide Others', 'hideOthers'), system('Show All', 'unhide'), separator,
        exit,
      ],
    }] : []),
    {
      label: say('File'),
      submenu: [
        command('New Task', 'newTask', 'CommandOrControl+N'),
        command('New Note', 'newNote', 'CommandOrControl+Alt+N'),
        separator,
        ...(mac ? [system('Close Window', 'close')] : [settings, separator, exit]),
      ],
    },
    {
      label: language === 'ru' ? 'Правка' : 'Edit',
      submenu: [
        command('Undo', 'undo', 'CommandOrControl+Z'),
        command('Redo', 'redo', mac ? 'Shift+Command+Z' : 'Ctrl+Y'),
        separator,
        system('Cut', 'cut'), system('Copy', 'copy'), system('Paste', 'paste'), system('Select All', 'selectAll'),
        separator,
        command('Search…', 'search', 'CommandOrControl+K'),
      ],
    },
    {
      label: say('View'),
      submenu: [
        command('Tasks', 'tasks', 'CommandOrControl+1'),
        command('Planner', 'planner', 'CommandOrControl+2'),
        command('Focus', 'timer', 'CommandOrControl+3'),
        command('Notes', 'notes', 'CommandOrControl+4'),
        command('Stats', 'history', 'CommandOrControl+5'),
        command('Modes', 'modes'),
        separator,
        system('Actual Size', 'resetZoom'), system('Zoom In', 'zoomIn'), system('Zoom Out', 'zoomOut'),
        separator,
        system('Full Screen', 'togglefullscreen'),
      ],
    },
    {
      label: say('Day'),
      submenu: [
        command(session === 'none' ? 'Start Focus' : session === 'paused' ? 'Resume' : 'Pause', 'startOrPause', 'Shift+CommandOrControl+S'),
        command('Plan My Day', 'planDay', 'Shift+CommandOrControl+P'),
      ],
    },
    {
      label: say('Window'),
      role: 'window',
      submenu: [
        system('Minimize', 'minimize'), system('Zoom', 'zoom'),
        ...(mac ? [separator, system('Bring All to Front', 'front')] : [system('Close Window', 'close')]),
      ],
    },
    { label: say('Help'), role: 'help', submenu: [{ id: 'feedback', label: say('Send Feedback…'), click: feedback }] },
  ];
}
