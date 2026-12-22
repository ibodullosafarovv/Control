import { useState, type CSSProperties } from 'react';
import { Header, type NavTab } from '../../desktop/components/Header';
import { TasksView } from '../../desktop/components/TasksView';
import { PlannerView } from '../../desktop/components/PlannerView';
import { ActiveSessionView } from '../../desktop/components/ActiveSessionView';
import { SessionCompletionView } from '../../desktop/components/SessionCompletionView';
import { NotesView } from '../../desktop/components/NotesView';
import { QuickCapture } from '../../desktop/components/QuickCapture';
import { HistoryView } from '../../desktop/components/HistoryView';
import { INITIAL_SETTINGS } from '../../desktop/services/defaultData';
import { THEMES } from '../../desktop/styles/themes';
import type { ActiveSessionState, ControlSession, DayPlan, Note, NoteFolder, ScheduleBlock, StudyMode, TaskItem } from '../../desktop/types';
import { day, tomorrow, sessionTime } from './clock';
import { priorities, workMinutes } from './timeline.mjs';

const theme = THEMES.dark;
const ignore = () => {};
const mode: StudyMode = {
  id: 'research', name: 'Deep Work', icon: 'BookOpen', color: '#6ccbb0', order: 0, isDefault: true,
  blocklist: ['youtube.com', 'reddit.com', 'instagram.com'], blockedApps: ['Telegram', 'Discord'],
  allowlist: [], blockingStrategy: 'dynamic_hosts', workDuration: 30, breakDuration: 5,
  createdAt: new Date(2026, 8, 1).toISOString(),
};
const writing: StudyMode = { ...mode, id: 'writing', name: 'Writing', color: '#f2ac61', icon: 'PenLine', order: 1, isDefault: false };
const study: StudyMode = { ...mode, id: 'study', name: 'Study', color: '#ac91fa', icon: 'GraduationCap', order: 2, isDefault: false };
const admin: StudyMode = { ...mode, id: 'admin', name: 'Admin', color: '#6db7f5', icon: 'ListChecks', order: 3, isDefault: false };
const modes = [mode, writing, study, admin];
const settings = { ...INITIAL_SETTINGS, defaultModeId: mode.id, soundEnabled: false, autoStartWork: true, dailyGoalMinutes: 360 };
const stamp = new Date(2026, 11, 2, 8).toISOString();
const taskDefinitions: Array<[string, StudyMode, boolean?]> = [
  ['Draft research outline', mode],
  [priorities[0], mode], [priorities[1], writing], [priorities[2], study],
  ['Compare sources', mode, true], ['Annotate two articles', mode], ['Practice calculus', study],
  ['Revise seminar slides', writing], ['Organize references', admin], ['Send feedback', admin],
  ['Back up research notes', admin], ['Sketch discussion points', writing], ['Review project deadlines', admin],
  ['Summarize the reading', study], ['File annotated PDFs', admin], ['Read and annotate', mode, true],
  ['Prepare seminar questions', study, true], ['Review methods', study, true],
  ['Draft project update', writing, true], ['Sort interview notes', admin, true],
];
const initialTasks: TaskItem[] = taskDefinitions.map(([title, taskMode, completed = false], index) => ({
  id: `night-task-${index}`, title, modeId: taskMode.id, order: index, cycles: 1,
  workMinutes: index === 0 ? workMinutes : taskMode.workDuration, breakMinutes: 5, completed, createdAt: stamp,
  priority: index >= 1 && index <= 3 ? 'high' : 'none',
}));
const focusTask = initialTasks[0];

const folders: NoteFolder[] = [
  { id: 'research', name: 'Research', color: '#63bca1', icon: 'BookOpen', modeId: mode.id, createdAt: stamp },
  { id: 'lectures', name: 'Lecture notes', color: '#a58cfa', icon: 'GraduationCap', createdAt: stamp },
  { id: 'ideas', name: 'Ideas', color: '#e9ad7c', icon: 'Lightbulb', createdAt: stamp },
];
const initialNotes: Note[] = [
  ['research', 'Reading list', 'Start with the two review articles.'],
  ['research', 'Interview prompts', 'Ask about the original data.'],
  ['lectures', 'Methods seminar', 'Compare the two sampling approaches.'],
  ['lectures', 'Week five', 'Revisit the examples before the next class.'],
  ['ideas', 'Opening question', 'What would change our conclusion?'],
  ['ideas', 'Ways to explain the result', 'Try a diagram in the introduction.'],
].map(([folderId, title, body], index) => ({
  id: `seed-note-${index}`, folderId, content: `${title}\n${body}`, createdAt: stamp, updatedAt: stamp,
}));

const palette = {
  personal: '#f593a0', rest: '#ffbb78', collaboration: '#81a5ff', movement: '#9bce7a',
};

function schedule(date: string, entries: Array<[string, string, string, string?]>): DayPlan {
  const status = date === day ? 'completed' : 'approved';
  const blocks = entries.map(([startTime, endTime, title, color], index): ScheduleBlock => {
    const task = color ? undefined : initialTasks.find(item => item.title === title);
    const taskMode = modes.find(item => item.id === task?.modeId);
    if (!color && (!task || !taskMode)) throw new Error(`Missing Planner task: ${title}`);
    const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    return {
      id: task === focusTask ? 'deep-work' : `${date}-${index}`, date, startTime, endTime,
      modeId: taskMode?.id ?? '', modeName: title, modeIcon: taskMode?.icon ?? 'Calendar',
      modeColor: taskMode?.color ?? color!, workDuration: minutes(endTime) - minutes(startTime),
      breakDuration: 0, cycles: 1, status: task === focusTask ? 'approved' : status,
      kind: task ? 'task' : 'event', timerEnabled: Boolean(task),
      ...(task && { taskId: task.id, taskTitle: task.title, cycleIndex: 1, cyclesTotal: 1 }),
    };
  });
  return { date, goals: [], timeWindows: [], isApproved: true, updatedAt: stamp, blocks };
}

const initialPlans: Record<string, DayPlan> = {
  [day]: schedule(day, [
    ['08:00', '08:35', 'Breakfast & inbox', palette.personal],
    ['09:00', '10:00', 'Read and annotate'],
    ['10:30', '11:15', 'Project check-in', palette.collaboration],
    ['12:00', '13:00', 'Prepare seminar questions'],
    ['13:05', '13:55', 'Lunch', palette.rest],
    ['14:15', '15:05', 'Draft project update'],
    ['15:15', '15:55', 'Library pickup', palette.movement],
    ['16:00', '16:40', 'Review methods'],
    ['16:55', '17:35', 'Study group', palette.collaboration],
    ['17:40', '18:18', 'Sort interview notes'],
    ['18:30', '19:15', 'Dinner', palette.personal],
    ['19:27', '20:07', 'Evening walk', palette.movement],
    ['20:18', '21:10', 'Compare sources'],
    ['21:10', '21:15', 'Rest break', palette.rest],
    ['21:15', '23:45', focusTask.title],
  ]),
  [tomorrow]: schedule(tomorrow, [
    ['08:08', '08:48', 'Breakfast & daily review', palette.personal],
    ['09:35', '09:58', 'Team check-in', palette.collaboration],
    ['10:35', '10:57', 'Library pickup', palette.movement],
    ['11:35', '12:15', 'Organize references'],
    ['12:23', '13:08', 'Lunch', palette.rest],
    ['13:20', '14:05', 'Methods seminar', palette.collaboration],
    ['14:15', '14:55', 'Practice calculus'],
    ['15:05', '15:55', 'Revise seminar slides'],
    ['16:04', '16:44', 'Annotate two articles'],
    ['16:55', '17:27', 'Send feedback'],
    ['17:35', '18:25', 'Campus run', palette.movement],
    ['18:35', '19:25', 'Dinner', palette.personal],
  ]),
};
const history: ControlSession[] = [
  ...[50, 35, 120, 90, 100, 145, 40, 75, 105, 80].map((minutes, index) => ({
    minutes, start: new Date(2026, 11, 1 - index * 3, 16).getTime(),
  })),
  ...[[60, 9], [60, 12], [40, 16]].map(([minutes, hour]) => ({
    minutes, start: new Date(2026, 11, 2, hour).getTime(),
  })),
].map(({ minutes, start }, index) => ({
  id: `history-${index}`, modeId: mode.id, modeName: mode.name, modeIcon: 'BookOpen', isChillMode: false,
  startTime: new Date(start).toISOString(), endTime: new Date(start + minutes * 60000).toISOString(),
  plannedWorkMinutes: minutes, actualWorkMinutes: minutes, completedCycles: 1, plannedCycles: 1,
  status: 'completed', countTowardStats: true,
}));

const rest: ActiveSessionState = {
  id: 'film-night-focus', strictness: 'strict', modeId: mode.id, modeName: mode.name,
  modeColor: mode.color!, modeIcon: mode.icon!, isChillMode: false, phase: 'short_break',
  phaseStartTime: sessionTime - 300000, phaseDurationSeconds: 300, workDurationMins: workMinutes, breakDurationMins: 5,
  totalCycles: 2, currentCycle: 1, completedCyclesCount: 1, accumulatedWorkSeconds: 52 * 60,
  isPaused: false, pauseStartedAt: null, totalPauseSecondsThisPhase: 0,
  taskIds: [initialTasks[4].id, focusTask.id], activeTaskId: focusTask.id, completedTaskIds: [],
  blocklist: mode.blocklist, blockedApps: mode.blockedApps, blockingStrategy: mode.blockingStrategy,
  countTowardStats: true, startedAt: new Date(sessionTime - 57 * 60000).toISOString(),
  sourceBlockId: 'deep-work', sourceBlockDate: day,
};

export interface FilmState {
  tab: NavTab;
  tasks: TaskItem[];
  plans: Record<string, DayPlan>;
  completion: ControlSession | null;
  notes: Note[];
  active: ActiveSessionState | null;
}
export const inspection: {
  state: FilmState | null;
  showPlannerTools: (open: boolean) => void; openQuickNote: (capture: number) => void;
} = {
  state: null, showPlannerTools: ignore, openQuickNote: ignore,
};

export function Workspace() {
  const [tab, setTab] = useState<NavTab>('planner');
  const [plannerTools, showPlannerTools] = useState(false);
  inspection.showPlannerTools = showPlannerTools;
  const [tasks, setTasks] = useState(initialTasks);
  const [plans, setPlans] = useState(initialPlans);
  const [active, setActive] = useState<ActiveSessionState | null>(rest);
  const [completion, setCompletion] = useState<ControlSession | null>(null);
  const [notes, setNotes] = useState(initialNotes);
  const [capture, setCapture] = useState<number | null>(null);
  inspection.openQuickNote = setCapture;
  inspection.state = { tab, tasks, plans, completion, notes, active };

  function addTask(title: string, modeId = mode.id, cycles = 1, workMinutes = mode.workDuration, breakMinutes = mode.breakDuration) {
    const task = {
      id: `film-task-${tasks.length + 1}`, title, modeId, order: tasks.length, cycles,
      workMinutes, breakMinutes, completed: false, createdAt: new Date().toISOString(),
    };
    setTasks(previous => [...previous, task]);
    return task;
  }

  function updateTask(task: TaskItem, expected: TaskItem) {
    if (!tasks.includes(expected)) return false;
    setTasks(previous => previous.map(item => item.id === task.id ? task : item));
    return true;
  }

  function finish(summary: ControlSession) {
    if (summary.actualWorkMinutes !== 202 || summary.finishedEarly || summary.tasksCompleted !== 2) {
      throw new Error(`Unexpected natural completion: ${JSON.stringify(summary)}`);
    }
    setCompletion(summary);
    setActive(null);
  }

  async function saveQuickNote(content: string) {
    if (!active) return { success: false, error: 'No active Focus session.' };
    const task = tasks.find(item => item.id === active.activeTaskId);
    const timestamp = new Date().toISOString();
    setNotes(previous => [...previous, {
      id: `film-focus-note-${previous.length}`, folderId: 'research', content, taskId: task?.id, taskTitle: task?.title,
      modeId: active.modeId, modeName: active.modeName, createdAt: timestamp, updatedAt: timestamp,
    }]);
    setCapture(null);
    return { success: true };
  }

  const sessions = completion ? [...history, completion] : history;
  return (
    <div className="control-shell flex flex-col overflow-hidden relative film-shell" style={{
      backgroundColor: theme.bgPrimary, color: theme.textPrimary, colorScheme: 'dark',
      '--control-surface': theme.bgCard, '--control-border': theme.border, '--control-secondary': theme.textSecondary,
      '--control-accent': theme.accent, '--control-accent-hover': theme.accentHover, '--control-on-accent': theme.accentText,
      '--control-danger': theme.danger,
    } as CSSProperties}>
      <Header activeTab={tab} onSelectTab={setTab} activeSession={active} isDark
        onOpenPreferences={ignore} onOpenCommandPalette={ignore} onToggleColorMode={ignore} onOpenReport={ignore} />
      <main data-section={tab} className="control-workspace flex-1 flex flex-col overflow-hidden relative z-10 min-w-0 min-h-0">
        {tab === 'tasks' && <TasksView tasks={tasks} modes={modes} sessions={sessions} dailyGoalMinutes={360}
          onAddTask={addTask} onUpdateTask={updateTask} onDeleteTask={ignore} onClearCompletedTasks={ignore} onReorderTasks={setTasks}
          onStartControlWithTask={ignore} onOpenPlanner={() => setTab('planner')} theme="dark" />}
        {tab === 'planner' && <PlannerView toolsOpen={plannerTools} modes={modes} tasks={tasks} sessions={sessions} plans={plans}
          onSavePlan={(date, plan) => setPlans(previous => ({ ...previous, [date]: plan }))}
          onOpenCalendarSettings={ignore} onStartBlockInTimer={ignore} theme="dark" />}
        {tab === 'timer' && (active ? (
          <div className="control-scroll-under-toolbar flex-1 flex flex-col overflow-hidden min-h-0">
            <ActiveSessionView sessionState={active} allTasks={tasks} modes={modes} onUpdateSessionState={setActive} onUpdateTask={updateTask}
              onAddTask={addTask} blockingActive onFinishSession={finish} onCancelSession={ignore} onRequestLeave={ignore}
              onCycleCompleted={id => {
                setTasks(previous => previous.map(task => task.id === id ? { ...task, cyclesCompleted: 1 } : task));
                if (active.sourceBlockDate && active.sourceBlockId) {
                  const date = active.sourceBlockDate;
                  setPlans(previous => ({ ...previous, [date]: { ...previous[date], blocks: previous[date].blocks.map(
                    block => block.id === active.sourceBlockId ? { ...block, status: 'completed' } : block,
                  ) } }));
                }
              }} theme="dark" settings={settings} />
          </div>
        ) : completion ? (
          <SessionCompletionView session={completion} onReturnToLauncher={() => setTab('tasks')}
            onViewHistory={() => setTab('history')} onViewTasks={() => setTab('tasks')} theme="dark" />
        ) : null)}
        {tab === 'notes' && <NotesView notes={notes} modes={modes} noteFolders={folders} onSaveNotes={setNotes}
          onSaveFolders={ignore} onSaveNotesAndFolders={setNotes} onBackToTasks={() => setTab('tasks')} theme="dark" />}
        {tab === 'history' && <HistoryView sessions={sessions} modes={modes} tasks={tasks} dailyGoalMinutes={360}
          onChangeDailyGoal={ignore} onClearAllSessions={ignore} onDeleteSession={ignore} onBackToTasks={() => setTab('tasks')} theme="dark" />}
      </main>
      {tab === 'timer' && active && capture !== null && (
        <aside className="film-quick-note" aria-label="Quick Note">
          <QuickCapture key={capture} theme="dark" onSave={saveQuickNote}
            onDismiss={() => setCapture(previous => previous === capture ? null : previous)} />
        </aside>
      )}
    </div>
  );
}
