import { useState, type CSSProperties } from 'react';
import { Header, type NavTab } from '../../src/components/Header';
import { TasksView } from '../../src/components/TasksView';
import { PlannerView } from '../../src/components/PlannerView';
import { FocusLauncher } from '../../src/components/FocusLauncher';
import { ActiveSessionView } from '../../src/components/ActiveSessionView';
import { SessionCompletionView } from '../../src/components/SessionCompletionView';
import { NotesView } from '../../src/components/NotesView';
import { QuickCapture } from '../../src/components/QuickCapture';
import { HistoryView } from '../../src/components/HistoryView';
import { INITIAL_SETTINGS } from '../../src/services/defaultData';
import { THEMES } from '../../src/styles/themes';
import type { ActiveSessionState, ControlSession, DayPlan, FocusStrictness, Note, NoteFolder, StudyMode, TaskItem } from '../../src/types';
import { day, sessionTime } from './clock';

const theme = THEMES.light;
const ignore = () => {};
const mode: StudyMode = {
  id: 'research', name: 'Research', icon: 'BookOpen', color: '#327767', order: 0, isDefault: true,
  blocklist: ['youtube.com', 'reddit.com', 'instagram.com'], blockedApps: ['Telegram', 'Discord'],
  allowlist: [], blockingStrategy: 'dynamic_hosts', workDuration: 15, breakDuration: 5,
  createdAt: new Date(2026, 8, 1).toISOString(),
};
const modes = [mode];
const settings = { ...INITIAL_SETTINGS, defaultModeId: mode.id, soundEnabled: false, dailyGoalMinutes: 60 };
const emptyFolders: NoteFolder[] = [];
const historyMinutes = [40, 60, 35, 45, 55, 25, 50, 40, 30, 60, 20, 45, 50, 35, 40, 35, 40, 45];
const history: ControlSession[] = historyMinutes.map((minutes, index) => {
  const offset = index === historyMinutes.length - 1 ? 0 : 1 + (16 - index) * (index < 8 ? 12 : 3);
  const start = new Date(2026, 11, 2 - offset, offset === 0 ? 7 : 16, index % 2 === 0 ? 0 : 15).getTime();
  return {
    id: `history-${index}`, modeId: mode.id, modeName: mode.name, modeIcon: 'BookOpen', isChillMode: false,
    startTime: new Date(start).toISOString(), endTime: new Date(start + minutes * 60000).toISOString(),
    plannedWorkMinutes: minutes, actualWorkMinutes: minutes, completedCycles: 1, plannedCycles: 1,
    status: 'completed', countTowardStats: true,
  };
});

export interface FilmState {
  tab: NavTab;
  tasks: TaskItem[];
  plans: Record<string, DayPlan>;
  completion: ControlSession | null;
  notes: Note[];
  active: ActiveSessionState | null;
}
export const inspection: {
  state: FilmState | null; credit: number; renderStats: () => void;
  showPlannerTools: (open: boolean) => void; openQuickNote: () => void;
} = {
  state: null, credit: 0, renderStats: ignore, showPlannerTools: ignore, openQuickNote: ignore,
};

export function Workspace() {
  const [tab, setTab] = useState<NavTab>('tasks');
  const [plannerTools, showPlannerTools] = useState(false);
  inspection.showPlannerTools = showPlannerTools;
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [plans, setPlans] = useState<Record<string, DayPlan>>({});
  const [active, setActive] = useState<ActiveSessionState | null>(null);
  const [completion, setCompletion] = useState<ControlSession | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [captureOpen, setCaptureOpen] = useState(false);
  inspection.openQuickNote = () => setCaptureOpen(true);
  const [minutes, setMinutes] = useState(25);
  const [, updateStats] = useState(0);
  inspection.renderStats = () => updateStats(value => value + 1);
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

  function start(workMinutes: number, taskId: string | null, strictness: FocusStrictness) {
    if (!taskId || strictness !== 'strict' || workMinutes !== 15) throw new Error('Focus must start in Strict with the 15-minute task');
    const source = plans[day]?.blocks.find(block => block.taskId === taskId);
    setActive({
      id: 'film-focus', modeId: mode.id, modeName: mode.name, modeColor: mode.color!, modeIcon: mode.icon!,
      isChillMode: false, phase: 'work', strictness, phaseStartTime: sessionTime,
      workDurationMins: workMinutes, breakDurationMins: 5, phaseDurationSeconds: workMinutes * 60,
      totalCycles: 1, currentCycle: 1, completedCyclesCount: 0, accumulatedWorkSeconds: 0,
      isPaused: false, pauseStartedAt: null, totalPauseSecondsThisPhase: 0, taskIds: [taskId],
      activeTaskId: taskId, completedTaskIds: [], blocklist: mode.blocklist, blockedApps: mode.blockedApps,
      blockingStrategy: mode.blockingStrategy, countTowardStats: true, startedAt: new Date(sessionTime).toISOString(),
      sourceBlockId: source?.id, sourceBlockDate: source?.date,
    });
  }

  function finish(summary: ControlSession) {
    if (summary.actualWorkMinutes !== 15 || summary.finishedEarly || summary.tasksCompleted !== 1) {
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
      id: 'film-focus-note', content, taskId: task?.id, taskTitle: task?.title,
      modeId: active.modeId, modeName: active.modeName, createdAt: timestamp, updatedAt: timestamp,
    }]);
    setCaptureOpen(false);
    return { success: true };
  }

  const sessions = completion ? [...history, completion] : history;
  const statsSessions = completion && inspection.credit > 0 ? [
    ...history, { ...completion, actualWorkMinutes: inspection.credit },
  ] : history;

  return (
    <div className="control-shell flex flex-col overflow-hidden relative film-shell" style={{
      backgroundColor: theme.bgPrimary, color: theme.textPrimary, colorScheme: 'light',
      '--control-surface': theme.bgCard, '--control-border': theme.border, '--control-secondary': theme.textSecondary,
      '--control-accent': theme.accent, '--control-accent-hover': theme.accentHover, '--control-on-accent': theme.accentText,
      '--control-danger': theme.danger,
    } as CSSProperties}>
      <div className="film-window-chrome" aria-hidden="true"><i /><i /><i /></div>
      <Header activeTab={tab} onSelectTab={setTab} activeSession={active} isDark={false}
        onOpenPreferences={ignore} onOpenCommandPalette={ignore} onToggleColorMode={ignore} onOpenReport={ignore} />
      <main data-section={tab} className="control-workspace flex-1 flex flex-col overflow-hidden relative z-10 min-w-0 min-h-0">
        {tab === 'tasks' && <TasksView tasks={tasks} modes={modes} sessions={sessions} dailyGoalMinutes={60}
          onAddTask={addTask} onUpdateTask={updateTask} onDeleteTask={ignore} onClearCompletedTasks={ignore} onReorderTasks={setTasks}
          onStartControlWithTask={ignore} onOpenPlanner={() => setTab('planner')} theme="light" />}
        {tab === 'planner' && <PlannerView toolsOpen={plannerTools} modes={modes} tasks={tasks} sessions={sessions} plans={plans}
          onSavePlan={(date, plan) => setPlans(previous => ({ ...previous, [date]: plan }))}
          onOpenCalendarSettings={ignore} onStartBlockInTimer={ignore} theme="light" />}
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
              }} theme="light" settings={settings} />
          </div>
        ) : completion ? (
          <SessionCompletionView session={completion} onReturnToLauncher={() => setTab('tasks')}
            onViewHistory={() => setTab('history')} onViewTasks={() => setTab('tasks')} theme="light" />
        ) : (
          <FocusLauncher minutes={minutes} onMinutes={setMinutes} mode={mode} tasks={tasks} blocking blockingAvailable blockingEnabled
            starting={false} onStart={start} onSaveMode={ignore} onBlocking={ignore} onOpenModes={ignore} theme="light" />
        ))}
        {tab === 'notes' && <NotesView notes={notes} modes={modes} noteFolders={emptyFolders} onSaveNotes={setNotes}
          onSaveFolders={ignore} onSaveNotesAndFolders={setNotes} onBackToTasks={() => setTab('tasks')} theme="light" />}
        {tab === 'history' && <HistoryView sessions={statsSessions} modes={modes} tasks={tasks} dailyGoalMinutes={60}
          onChangeDailyGoal={ignore} onClearAllSessions={ignore} onDeleteSession={ignore} onBackToTasks={() => setTab('tasks')} theme="light" />}
      </main>
      {active && captureOpen && (
        <aside className="film-quick-note" aria-label="Quick Note">
          <QuickCapture theme="light" onSave={saveQuickNote} onDismiss={() => setCaptureOpen(false)} />
        </aside>
      )}
    </div>
  );
}
