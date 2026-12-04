import { useState, type CSSProperties } from 'react';
import { Header, type NavTab } from '../../src/components/Header';
import { TasksView } from '../../src/components/TasksView';
import { PlannerView } from '../../src/components/PlannerView';
import { ActiveSessionView } from '../../src/components/ActiveSessionView';
import { SessionCompletionView } from '../../src/components/SessionCompletionView';
import { NotesView } from '../../src/components/NotesView';
import { QuickCapture } from '../../src/components/QuickCapture';
import { HistoryView } from '../../src/components/HistoryView';
import { INITIAL_SETTINGS } from '../../src/services/defaultData';
import { THEMES } from '../../src/styles/themes';
import type { ActiveSessionState, ControlSession, DayPlan, Note, NoteFolder, ScheduleBlock, StudyMode, TaskItem } from '../../src/types';
import { day, sessionTime } from './clock';
import { priorities, workMinutes } from './timeline.mjs';

const theme = THEMES.dark;
const ignore = () => {};
const mode: StudyMode = {
  id: 'research', name: 'Deep Work', icon: 'BookOpen', color: '#327767', order: 0, isDefault: true,
  blocklist: ['youtube.com', 'reddit.com', 'instagram.com'], blockedApps: ['Telegram', 'Discord'],
  allowlist: [], blockingStrategy: 'dynamic_hosts', workDuration: 30, breakDuration: 5,
  createdAt: new Date(2026, 8, 1).toISOString(),
};
const modes = [mode];
const settings = { ...INITIAL_SETTINGS, defaultModeId: mode.id, soundEnabled: false, autoStartWork: true, dailyGoalMinutes: 360 };
const stamp = new Date(2026, 11, 2, 8).toISOString();
const taskTitles = [
  'Draft research outline', ...priorities, 'Compare sources', 'Annotate two articles', 'Practice calculus',
  'Revise seminar slides', 'Organize references', 'Send feedback', 'Back up research notes',
  'Sketch discussion points', 'Review project deadlines', 'Summarize the reading', 'File annotated PDFs',
];
const initialTasks: TaskItem[] = taskTitles.map((title, index) => ({
  id: `night-task-${index}`, title, modeId: mode.id, order: index, cycles: 1,
  workMinutes: index === 0 ? workMinutes : 30, breakMinutes: 5, completed: index === 4, createdAt: stamp,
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

function block(id: string, title: string, startTime: string, endTime: string, status: ScheduleBlock['status'], color: string): ScheduleBlock {
  return {
    id, date: day, startTime, endTime, modeId: '', modeName: title, modeIcon: 'BookOpen', modeColor: color,
    workDuration: 30, breakDuration: 0, cycles: 1, status, kind: 'event', timerEnabled: false,
  };
}

const initialPlans: Record<string, DayPlan> = {
  [day]: {
    date: day, goals: [], timeWindows: [], isApproved: true, updatedAt: stamp,
    blocks: [
      block('morning', 'Read and annotate', '09:00', '10:00', 'completed', '#6cb6a1'),
      block('seminar', 'Seminar prep', '12:00', '13:00', 'completed', '#9b8be1'),
      block('review', 'Review lecture notes', '16:00', '16:40', 'completed', '#6cb6a1'),
      block('dinner', 'Dinner', '18:30', '19:15', 'completed', '#b78872'),
      block('sources', 'Compare sources', '20:18', '21:10', 'completed', '#6cb6a1'),
      block('rest', 'Rest break', '21:10', '21:15', 'approved', '#b78872'),
      {
        ...block('deep-work', focusTask.title, '21:15', '23:45', 'approved', '#6cb6a1'),
        modeId: mode.id, kind: 'task', timerEnabled: true, workDuration: workMinutes,
        taskId: focusTask.id, taskTitle: focusTask.title, cycleIndex: 1, cyclesTotal: 1,
      },
    ],
  },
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
