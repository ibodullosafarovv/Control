import { StudyMode, UserSettings, ControlAppData } from '../types';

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

export const DEFAULT_MODE_ID = 'mode-default';

export const INITIAL_MODES: StudyMode[] = [
  {
    id: DEFAULT_MODE_ID,
    name: 'Default',
    icon: 'Shield',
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
    blocklist: DEFAULT_BLOCKLIST.filter(domain => domain !== 'discord.com'),
    blockedApps: ['Steam'],
    allowlist: [],
    blockingStrategy: 'dynamic_hosts',
    isDefault: false,
    order: 1,
    createdAt: new Date().toISOString(),
  },
  {
    id: 'mode-deep-work',
    name: 'Deep Work',
    icon: 'Zap',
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
    name: 'Break',
    icon: 'Coffee',
    color: '#f43f5e', // Rose
    blocklist: [],
    blockedApps: [],
    allowlist: [],
    blockingStrategy: 'none',
    isChillMode: true,
    countTowardStats: false,
    isDefault: false,
    order: 3,
    createdAt: new Date().toISOString(),
  },
];

export const INITIAL_SETTINGS: UserSettings = {
  userName: '',
  setupCompleted: false,
  theme: 'light',
  soundEnabled: true,
  soundVolume: 0.7,
  launchAtLogin: true,
  autoStartBreaks: true,
  autoStartWork: false,
  defaultModeId: DEFAULT_MODE_ID,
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
  feedbackTelemetryConsent: false,
  installationId: '',
  lastTelemetryDate: '',
};

export const INITIAL_APP_DATA: ControlAppData = {
  modes: INITIAL_MODES,
  modeFolders: [],
  notes: [],
  noteFolders: [],
  sessions: [],
  tasks: [],
  activeSession: null,
  settings: INITIAL_SETTINGS,
  plans: {},
};
