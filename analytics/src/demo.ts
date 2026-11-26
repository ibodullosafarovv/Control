import { datesFor, type Downloads, type Overview, type Report, type Users } from './api';

const reports: Report[] = [
  { id: 'calendar', type: 'bug', subject: 'Calendar blocks shift after reconnecting', description: 'After reconnecting my calendar, two focus blocks appeared an hour later than expected.', status: 'open', priority: 'high', unread: true },
  { id: 'widgets', type: 'feature', subject: 'Weekly focus summary widget', description: 'A weekly total on the desktop would help me see how much time I spent in focus sessions.', status: 'triaged', priority: 'normal', unread: true },
  { id: 'timer', type: 'general', subject: 'Focus timer feedback', description: 'The new timer layout makes it easier to see how much time is left.', status: 'resolved', priority: 'low', unread: false },
].map((report, index) => ({
  contactEmail: '', internalNotes: '', hasAttachment: false, appVersion: '1.0.1',
  createdAt: datesFor(5).reverse()[index] + 'T10:00:00.000Z',
  updatedAt: datesFor(1)[0] + 'T10:00:00.000Z',
  ...report,
} as Report));

export const demoReports = reports;

const users: Users = {
  totalInstallations: 142, newInstallations: 0, returningInstallations: 142,
  appVersions: [{ name: '1.0.1', count: 105 }, { name: '1.0.0', count: 29 }, { name: 'Unknown', count: 8 }],
  macOSVersions: [{ name: '26.1', count: 85 }, { name: '26.0', count: 41 }, { name: '15.7', count: 16 }],
  architectures: [{ name: 'Apple silicon', count: 126 }, { name: 'Intel', count: 16 }],
};

const dailyDownloads = [15, 7, 9, 13, 5, 28, 22, 4, 17, 11, 6, 12];
const sampleDates = datesFor(90);
function dailyInstalls(dates: string[]) {
  return dates.map(day => {
    const index = sampleDates.indexOf(day);
    const recent = [2, 1, 0, 1, 3, 9, 4];
    const count = index >= sampleDates.length - recent.length
      ? recent[index - (sampleDates.length - recent.length)]
      : Math.round((Math.sin(index * 0.68) + 1) * 0.72);
    return { day, count };
  });
}

export function demoUsers(dates: string[]): Users {
  const newInstallations = dailyInstalls(dates).reduce((sum, item) => sum + item.count, 0);
  return { ...users, newInstallations, returningInstallations: users.totalInstallations - newInstallations };
}

export function demoOverview(dates: string[]): Overview {
  const installActivity = dailyInstalls(dates);
  return {
    downloads: dates.reduce((sum, day) => sum + dailyDownloads[Math.max(0, sampleDates.indexOf(day)) % dailyDownloads.length], 0),
    installations: installActivity.reduce((sum, item) => sum + item.count, 0),
    dailyActive: 24, weeklyActive: 68, monthlyActive: 113, openReports: 1,
    activity: dates.map((day, index) => {
      const installations = Math.round(18 + 6 * Math.sin(index * 0.6) + 5 * Math.cos(index * 0.33) + index / 9);
      return { day, installations, events: installations * 2 + index % 9 };
    }),
    installActivity,
    recent: reports.map(report => ({ kind: 'report', label: report.id, at: report.createdAt })),
    reportsByType: [{ type: 'bug', count: 1 }, { type: 'feature', count: 1 }, { type: 'general', count: 1 }],
  };
}

export function demoDownloads(dates: string[]): Downloads {
  const { downloads, installations } = demoOverview(dates);
  return {
    requests: downloads, confirmedInstalls: installations,
    history: dailyInstalls(dates).filter(entry => entry.count > 0).reverse().slice(0, 8).map(entry => ({
      kind: 'install', appVersion: '1.0.1', platform: 'macOS', referrer: 'https://controlapp.dev',
      channel: 'stable', at: entry.day + 'T12:00:00Z',
    })),
    referrers: [{ name: 'controlapp.dev', count: downloads }, { name: 'github.com', count: installations }],
    versions: [{ name: '1.0.1', count: downloads }, { name: '1.0.0', count: installations }],
    platforms: [{ name: 'macOS', count: downloads + installations }],
  };
}
