import { StudyMode, UserSettings, ControlAppData, TaskItem } from '../types';

export const DEFAULT_BLOCKLIST = [
  'youtube.com',
  'twitter.com',
  'x.com',
  'reddit.com',
  'instagram.com',
  'tiktok.com',
  'twitch.tv',
  'netflix.com',
  'facebook.com',
  'news.ycombinator.com',
  'discord.com',
];

export const DEFAULT_BLOCKED_APPS = [
  'Discord',
  'Slack',
  'Telegram',
  'WhatsApp',
  'Spotify',
  'Steam',
];

export const INITIAL_MODES: StudyMode[] = [
  {
    id: 'mode-deep-work',
    name: 'Deep Work',
    icon: 'Brain',
    color: '#38bdf8', // Sky
    blocklist: DEFAULT_BLOCKLIST,
    blockedApps: DEFAULT_BLOCKED_APPS,
    allowlist: [],
    blockingStrategy: 'dynamic_hosts',
    isDefault: true,
    order: 0,
    createdAt: new Date().toISOString(),
  },
  {
    id: 'mode-study',
    name: 'Study',
    icon: 'BookOpen',
    color: '#10b981', // Emerald
    blocklist: DEFAULT_BLOCKLIST,
    blockedApps: DEFAULT_BLOCKED_APPS,
    allowlist: [],
    blockingStrategy: 'dynamic_hosts',
    isDefault: false,
    order: 1,
    createdAt: new Date().toISOString(),
  },
  {
    id: 'mode-chess',
    name: 'Chess',
    icon: 'Trophy',
    color: '#f59e0b', // Amber
    blocklist: DEFAULT_BLOCKLIST,
    blockedApps: DEFAULT_BLOCKED_APPS,
    allowlist: [],
    blockingStrategy: 'dynamic_hosts',
    isDefault: false,
    order: 2,
    createdAt: new Date().toISOString(),
  },
  {
    id: 'mode-chill',
    name: 'Chill / Free Time',
    icon: 'Coffee',
    color: '#f43f5e', // Rose
    blocklist: [],
    blockedApps: [],
    allowlist: [],
    blockingStrategy: 'none',
    isDefault: false,
    order: 3,
    createdAt: new Date().toISOString(),
  },
];

export const INITIAL_TASKS: TaskItem[] = [
  {
    id: 'task-1',
    title: 'Complete SAT Reading Module',
    completed: false,
    order: 0,
    createdAt: new Date().toISOString(),
  },
  {
    id: 'task-2',
    title: 'Review mistake analysis & notes',
    completed: false,
    order: 1,
    createdAt: new Date().toISOString(),
  },
  {
    id: 'task-3',
    title: 'Vocabulary & formula review',
    completed: false,
    order: 2,
    createdAt: new Date().toISOString(),
  },
];

export const INITIAL_SETTINGS: UserSettings = {
  userName: '',
  setupCompleted: false,
  theme: 'serika',
  soundEnabled: true,
  soundVolume: 0.7,
  launchAtLogin: true,
  autoStartBreaks: true,
  autoStartWork: false,
  defaultModeId: 'mode-deep-work',
  blockingEnabled: true,
  blockingStrategy: 'dynamic_hosts',
  dailyGoalMinutes: 120,
  googleCalendar: {
    connected: false,
    calendarId: 'primary',
    autoColorEvents: true,
    defaultReminderMinutes: 10,
  },
  obsidian: {
    enabled: false,
    vaultPath: '',
    folderName: 'Tasks',
    syncFormat: 'both',
    autoSync: true,
    includeCompleted: true,
  },
  minimalModeOnControl: true,
  reducedMotion: false,
  dyslexicFont: false,
};

export const INITIAL_APP_DATA: ControlAppData = {
  modes: INITIAL_MODES,
  modeFolders: [],
  notes: [],
  noteFolders: [],
  sessions: [],
  tasks: INITIAL_TASKS,
  activeSession: null,
  settings: INITIAL_SETTINGS,
  plans: {},
};
