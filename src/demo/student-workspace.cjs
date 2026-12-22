#!/usr/bin/env node
// Generate a repeatable, self-contained workspace for manually captured screenshots.
const fs = require('node:fs');
const path = require('node:path');
const { INITIAL_APP_DATA } = require('../../dist-electron/src/desktop/services/defaultData.js');
const { controlAppData } = require('../../dist-electron/services/electron/ipcModels.js');
const output = process.argv[2];
if (!output || process.argv.length !== 3) throw Error('Usage: node src/demo/student-workspace.cjs OUTPUT_DATA_JSON');
if (fs.existsSync(output)) throw Error('Output already exists; choose a new path.');
const data = structuredClone(INITIAL_APP_DATA);
const day = '2026-11-30';
const now = '2026-11-30T08:00:00+05:00';
const domains = ['youtube.com', 'reddit.com', 'instagram.com', 'tiktok.com', 'chess.com', 'x.com', 'twitter.com'];
const apps = ['Telegram', 'Discord', 'Steam', 'Messages'];
const presets = [
  ['mode-default', 'Deep Work', '#38bdf8', 50, 10],
  ['mode-study', 'Study', '#34d399', 25, 5],
  ['mode-coding', 'Coding', '#a78bfa', 90, 15],
  ['mode-sprint', 'Quick Sprint', '#fb923c', 15, 3],
];
data.modes = presets.map(([id, name, color, workDuration, breakDuration], order) => ({
  id, name, color, icon: 'Shield', workDuration, breakDuration, cycles: 1, order,
  isDefault: order === 0, createdAt: now, blocklist: [...domains], blockedApps: [...apps],
  allowlist: [], allowedApps: [], websiteRestrictionMode: 'blocklist', appRestrictionMode: 'blocklist',
  blockingStrategy: 'dynamic_hosts',
}));
const entries = [
  ['Study calculus', 60, 'mode-study'], ['Build portfolio website', 90, 'mode-default'],
  ['Review research papers', 45, 'mode-study'], ['Practice Java', 45, 'mode-coding'],
  ['Review lecture notes', 25, 'mode-study'], ['Plan the week', 15, 'mode-sprint'],
  ['Read 20 pages', 30, 'mode-study'],
];
data.tasks = entries.map(([title, minutes, modeId], i) => ({
  id: `student-task-${i}`, title, modeId, completed: i >= 5, order: i,
  createdAt: '2026-11-23T08:00:00+05:00', estimateMinutes: minutes,
  workMinutes: minutes, cycles: 1, ...(i >= 5 ? { completedAt: i === 6 ? '2026-11-30T15:30:00+05:00' : '2026-11-29T17:00:00+05:00' } : {}),
  ...(i === 0 ? { controlMinutes: 20 } : {}),
}));
const times = [['08:00','09:00'],['09:15','10:45'],['11:00','11:45'],['13:00','13:45'],['14:00','14:25'],null,['15:00','15:30']];
const blocks = data.tasks.flatMap((task, i) => {
  if (!times[i]) return [];
  const mode = data.modes.find(m => m.id === task.modeId);
  return [{ id: `student-block-${i}`, date: day, startTime: times[i][0], endTime: times[i][1],
    kind: 'task', modeId: mode.id, modeName: task.title, modeIcon: mode.icon, modeColor: mode.color,
    workDuration: task.estimateMinutes, breakDuration: 0, cycles: 1, taskId: task.id, taskTitle: task.title,
    cycleIndex: 1, cyclesTotal: 1, status: i === 6 ? 'completed' : 'approved', timerEnabled: false }];
});
blocks.push({ id: 'student-lunch', date: day, startTime: '12:00', endTime: '13:00', kind: 'event',
  modeId: '', modeName: 'Lunch break', modeIcon: 'Coffee', modeColor: '#94a3b8',
  workDuration: 60, breakDuration: 0, cycles: 1, status: 'approved', timerEnabled: false });
blocks.sort((a,b) => a.startTime.localeCompare(b.startTime));
data.plans = { [day]: { date: day, blocks, goals: [], timeWindows: [], isApproved: true, updatedAt: now } };
data.notes = [{ id:'student-note', content:'# Portfolio ideas\n\n- Show the problem and what I built.\n- Add a short case study for each project.\n- Ask a classmate for feedback.', createdAt:now, updatedAt:now }];
data.modeFolders = []; data.noteFolders = []; data.activeSession = null;
data.settings = { ...data.settings, userName: 'Alex', setupCompleted: true, theme: 'dark',
  launchAtLogin: false, soundEnabled: false, defaultModeId: 'mode-default', dailyGoalMinutes: 120,
  googleCalendar: { ...data.settings.googleCalendar, connected: false, autoSync: false },
  obsidian: { ...data.settings.obsidian, enabled: false } };
// Vary both session counts and durations, leaving genuine gaps and lighter days.
const recent = [[20], [], [50,35,45], [25], [60,45,35], [50,25], [90,40,30],
  [50,45], [], [25,30], [90,45,25], [50,35], [60], [45,25,35]];
data.sessions = [];
function addSession(offset, minutes, index) {
  const date = new Date('2026-11-30T00:00:00+05:00'); date.setUTCDate(date.getUTCDate() - offset);
  const start = new Date(date.getTime() + (9 * 60 + index * 120) * 60000);
  const task = data.tasks[(offset + index) % 5]; const mode = data.modes.find(m => m.id === task.modeId);
  data.sessions.push({ id:`student-session-${offset}-${index}`, modeId:mode.id, modeName:mode.name,
    modeIcon:mode.icon, isChillMode:false, startTime:start.toISOString(), endTime:new Date(+start + minutes*60000).toISOString(),
    plannedWorkMinutes:minutes, actualWorkMinutes:minutes, plannedCycles:1, completedCycles:1,
    status:'completed', countTowardStats:true, tasksTotal:1, tasksCompleted:1,
    taskTitles:[task.title], completedTaskTitles:[task.title], wallMinutes:minutes });
}
recent.forEach((sessions, offset) => sessions.forEach((minutes, index) => addSession(offset, minutes, index)));
// Earlier scattered study days make the annual heatmap useful without a perfect streak.
for (let offset = 14; offset < 210; offset++) {
  const n = (offset * 37 + Math.floor(offset / 7) * 17) % 19;
  if (n < 7) addSession(offset, [20,25,35,45,50,75,90][(offset * 11) % 7], 0);
  if (n === 2 || n === 5) addSession(offset, [25,40,50][offset % 3], 1);
}
if (!controlAppData(data)) throw Error('Generated data failed Control validation.');
fs.writeFileSync(path.resolve(output), JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 });
console.log(`Wrote ${data.tasks.length} tasks, ${data.modes.length} modes, and ${data.sessions.length} sessions to ${path.resolve(output)}`);
