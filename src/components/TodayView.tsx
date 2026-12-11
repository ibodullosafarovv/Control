import { ChoicePicker } from './ChoicePicker';
import React, { useEffect, useState } from 'react';
import { ArrowRight, Play, Check, CalendarDays, Target } from 'lucide-react';
import type { ActiveSessionState, ControlAppData, DayPlan, StudyMode, TaskItem, ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { localDayKey, minutesOnDay } from '../services/progress';
import { resolveSessionCycles, resolveTaskBreakMinutes, resolveTaskWorkMinutes, sessionWallMinutes } from '../services/sessionFlow';
import { replanRemainingDay, clockMinutes } from '../services/today';
import { dueReviews } from '../services/reviews';
import { stripDateSuffix } from '../services/taskTitles';
import type { NavTab } from './Header';

interface Props {
  data: ControlAppData;
  theme: ThemeId;
  activeSession: ActiveSessionState | null;
  isStarting: boolean;
  onNavigate: (tab: NavTab) => void;
  onPriority: (date: string, taskId: string) => void;
  onUpdateTask: (task: TaskItem) => void;
  onSavePlan: (date: string, plan: DayPlan) => void;
  onStart: (mode: StudyMode, ids: string[], overrides: { workMins: number; breakMins: number; cycles: number }) => Promise<boolean>;
}

export function TodayView({ data, theme, activeSession, isStarting, onNavigate, onPriority, onUpdateTask, onSavePlan, onStart }: Props) {
  const colors = THEMES[theme];
  const [now, setNow] = useState(new Date());
  useEffect(() => { const id = window.setInterval(() => setNow(new Date()), 30000); return () => clearInterval(id); }, []);
  const date = localDayKey(now);
  const pending = data.tasks.filter(t => !t.completed);
  const priority = data.settings.todayPriority?.date === date ? pending.find(t => t.id === data.settings.todayPriority?.taskId) : undefined;
  const [selectedId, setSelectedId] = useState('');
  const task = data.tasks.find(t => t.id === selectedId && !t.completed) || priority;
  const [modeId, setModeId] = useState(data.settings.defaultModeId);
  const mode = data.modes.find(m => m.id === (task?.modeId || modeId)) || data.modes[0];
  const [intent, setIntent] = useState<'focus' | 'sprint' | 'planned'>('focus');
  const work = intent === 'sprint' ? 25 : resolveTaskWorkMinutes(task, undefined, mode?.workDuration);
  const rest = resolveTaskBreakMinutes(task, undefined, mode?.breakDuration);
  const cycles = intent === 'planned' ? resolveSessionCycles({ tasks: data.tasks, taskIds: task ? [task.id] : [], modeCycles: mode?.cycles ?? 1 }) : 1;
  const wall = sessionWallMinutes(work, rest, cycles);
  const goal = data.settings.dailyGoalMinutes || 120;
  const minutes = minutesOnDay(data.sessions.filter(s => s.countTowardStats && ['completed', 'cancelled'].includes(s.status)), date);
  const plan = data.plans[date];
  const blocks = (plan?.blocks || []).filter(b => b.status !== 'completed').sort((a, b) => a.startTime.localeCompare(b.startTime));
  const reviews = dueReviews(data.tasks, date);
  const [previewOpen, setPreviewOpen] = useState(false);
  const replan = previewOpen && plan ? replanRemainingDay(plan, now, activeSession?.sourceBlockId) : null;
  const [message, setMessage] = useState('');
  const shieldRequested = !!mode && data.settings.blockingEnabled !== false && mode.blockingStrategy !== 'none' && !mode.isChillMode;
  const completedToday = data.tasks.filter(t => t.completed && t.completedAt && localDayKey(new Date(t.completedAt)) === date);

  return <div className="flex-1 overflow-y-auto p-6 md:p-10"><div className="max-w-6xl mx-auto space-y-7">
    <header className="window-drag-region flex justify-between items-end gap-4 flex-wrap"><div><p className="text-sm mb-2" style={{ color: colors.textSecondary }}>{now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</p><h1 className="text-3xl font-semibold tracking-tight">Make room for what matters.</h1></div><button className="quiet-button" onClick={() => onNavigate('tasks')}>Open task backlog <ArrowRight size={16} /></button></header>
    {activeSession && <button className="quiet-card w-full flex justify-between items-center text-left" onClick={() => onNavigate('timer')}><span>{activeSession.isPaused ? 'Paused' : 'In progress'} · {activeSession.modeName}</span><span className="flex items-center gap-2">Return to session <ArrowRight size={16} /></span></button>}
    <div className="grid lg:grid-cols-[1.4fr_1fr] gap-6 items-start">
      <div className="space-y-6">
        <section className="quiet-card space-y-5"><div className="flex items-center gap-2 text-sm" style={{ color: colors.accent }}><Target size={18} /> Today’s priority</div><h2 className="text-2xl font-semibold">{priority ? stripDateSuffix(priority.title) : 'What would make today worthwhile?'}</h2><label className="block text-sm">Choose one outcome<ChoicePicker aria-label="Choose one outcome" className="quiet-input mt-2" value={priority?.id || ''} onChange={e => { onPriority(date, e.target.value); setSelectedId(''); }}><option value="">Choose a task…</option>{pending.map(t => <option key={t.id} value={t.id}>{stripDateSuffix(t.title)}</option>)}</ChoicePicker></label>{priority && <button className="quiet-button" onClick={() => onUpdateTask({ ...priority, completed: true, completedAt: new Date().toISOString() })}><Check size={16} /> Mark outcome done</button>}{!pending.length && <button className="quiet-button" onClick={() => onNavigate('tasks')}>Add your first task <ArrowRight size={16} /></button>}</section>
        <section className="quiet-card space-y-5"><h2 className="text-lg font-semibold">Your next session</h2><div className="flex flex-wrap gap-2">{([['focus', 'Focus now'], ['sprint', '25-minute sprint'], ['planned', 'Planned cycles']] as const).map(([value, label]) => <button key={value} className="quiet-button" aria-pressed={intent === value} onClick={() => setIntent(value)} style={intent === value ? { background: colors.accent, color: colors.accentText, borderColor: colors.accent } : {}}>{label}</button>)}</div>
          <label className="block text-sm">Task<ChoicePicker aria-label="Task" className="quiet-input mt-2" value={task?.id || ''} onChange={e => setSelectedId(e.target.value)}><option value="">{priority ? 'Today’s priority' : 'Open focus — no task'}</option>{pending.map(t => <option key={t.id} value={t.id}>{stripDateSuffix(t.title)}</option>)}</ChoicePicker></label>
          {!task?.modeId && <label className="block text-sm">Mode<ChoicePicker aria-label="Mode" className="quiet-input mt-2" value={mode?.id || ''} onChange={e => setModeId(e.target.value)}>{data.modes.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</ChoicePicker></label>}
          <div className="grid grid-cols-3 gap-4 py-3 border-y" style={{ borderColor: colors.border }}>{[['Focus', `${work} min × ${cycles}`], ['Breaks', cycles > 1 ? `${rest} min between` : 'No break needed'], ['Finish around', new Date(now.getTime() + wall * 60000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })]].map(([label, value]) => <div key={label}><p className="text-xs mb-1" style={{ color: colors.textSecondary }}>{label}</p><p className="text-sm">{value}</p></div>)}</div>
          <p className="text-sm" style={{ color: colors.textSecondary }}>{mode?.name || 'Create a mode to begin'} · {shieldRequested ? `Shield requested · ${mode?.blocklist.length || 0} sites, ${mode?.blockedApps.length || 0} apps` : 'Shield off'}</p>
          <button disabled={!mode || !!activeSession || isStarting} className="quiet-button w-full justify-center py-3" style={{ background: colors.accent, color: colors.accentText }} onClick={async () => { if (mode) { const started = await onStart(mode, task ? [task.id] : [], { workMins: work, breakMins: rest, cycles }); if (!started) setMessage('Session did not start. Check Shield or try again.'); } }}><Play size={16} />{isStarting ? 'Starting…' : activeSession ? 'Session already in progress' : `Start ${wall}-minute session`}</button>
        </section>
      </div>
      <div className="space-y-6">
        <section className="quiet-card space-y-3"><div className="flex justify-between"><h2 className="font-semibold">Today’s focus</h2><span>{minutes} / {goal} min</span></div><progress className="w-full h-2" style={{ accentColor: colors.accent }} value={Math.min(minutes, goal)} max={goal} aria-label="Daily focus goal" /><p className="text-sm" style={{ color: colors.textSecondary }}>{completedToday.length} tasks completed today · {minutes >= goal ? 'Daily goal reached.' : `${Math.max(0, goal - minutes)} minutes to your goal.`}</p><button className="quiet-button" onClick={() => onNavigate('history')}>See activity heatmap <ArrowRight size={16} /></button></section>
        <section className="quiet-card space-y-4"><div className="flex justify-between items-center"><h2 className="font-semibold flex gap-2 items-center"><CalendarDays size={18} /> Rest of today</h2><button className="text-sm" style={{ color: colors.accent }} onClick={() => onNavigate('planner')}>Open plan</button></div>{blocks.length ? blocks.slice(0, 5).map(b => <div key={b.id} className="flex gap-3 text-sm"><span className="tabular-nums shrink-0" style={{ color: colors.textSecondary }}>{b.startTime}</span><span>{b.taskTitle || b.modeName}{clockMinutes(b.endTime) <= now.getHours() * 60 + now.getMinutes() && <span className="block text-xs" style={{ color: colors.warning }}>Missed · ready to reschedule</span>}</span></div>) : <p className="text-sm" style={{ color: colors.textSecondary }}>An open day. Add a block in your planner when you’re ready.</p>}{blocks.length > 0 && <button className="quiet-button" onClick={() => setPreviewOpen(!previewOpen)}>{previewOpen ? 'Close preview' : 'Replan remaining day'}</button>}
          {replan && <div className="space-y-3 text-sm border-t pt-3" style={{ borderColor: colors.border }}><p>Keep appointments fixed; fit unfinished focus blocks around them.</p>{replan.changes.map(c => <div key={c.id}><p>{c.title}</p><p style={{ color: colors.textSecondary }}>{c.before} → {c.after}</p></div>)}{replan.unscheduled.length > 0 && <p style={{ color: colors.warning }}>{replan.unscheduled.length} blocks won’t fit today. Adjust them in the planner before applying.</p>}{!replan.changes.length && <p>No changes needed.</p>}<button className="quiet-button" disabled={!replan.changes.length || replan.unscheduled.length > 0} onClick={() => { onSavePlan(date, replan.plan); setPreviewOpen(false); setMessage('Your remaining day has been replanned.'); }}>Apply {replan.changes.length} changes</button></div>}
        </section>
        {reviews.length > 0 && <section className="quiet-card space-y-3"><h2 className="font-semibold">Keep it fresh</h2><p className="text-sm" style={{ color: colors.textSecondary }}>{reviews.length} reviews ready. A little recall can be a useful warm-up.</p><button className="quiet-button" onClick={() => onNavigate('tasks')}>Open due reviews <ArrowRight size={16} /></button></section>}
      </div>
    </div><p role="status" className="text-sm" style={{ color: colors.textSecondary }}>{message}</p>
  </div></div>;
}
