import { language, locale, modeLabel, tr } from '../language';
import { GoalPicker } from './TimePicker';
import React, { useState } from 'react';
import { CheckCircle2, ChevronDown, Trash2 } from 'lucide-react';
import { ActivitySample, DistractionEvent, ControlSession, StudyMode, TaskItem, ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { DynamicIcon } from './DynamicIcon';
import { FocusHeatmap } from './FocusHeatmap';
import { LiquidSegmentedControl } from './LiquidSegmentedControl';
import { streakFromDays, computeWeeklyDigest, countsTowardStats, endOfLastWeek, localDayKey, minutesByLocalDay } from '../services/progress';
import { formatDayTime } from '../services/formatDate';
import { formatTime12h } from '../services/calendarGrid';
import { attributeApp, timelineByDay, usageFromTimeline } from '../services/activity';
import './Stats.css';

const full = (part: number) => ({ '--full': `${part * 100}%` }) as React.CSSProperties;

interface HistoryViewProps {
  sessions: ControlSession[];
  modes: StudyMode[];
  tasks: TaskItem[];
  dailyGoalMinutes?: number;
  activitySamples?: ActivitySample[];
  onChangeDailyGoal: (minutes: number) => void;
  distractions?: DistractionEvent[];
  onSaveModes?: (modes: StudyMode[]) => void;
  onDeleteSession: (sessionId: string) => void;
  onClearAllSessions: () => void;
  theme: ThemeId;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  sessions,
  modes,
  tasks,
  dailyGoalMinutes,
  activitySamples,
  onChangeDailyGoal,
  distractions,
  onSaveModes,
  onDeleteSession,
  onClearAllSessions,
  theme,
}) => {
  const currentTheme = THEMES[theme];
  const [week, setWeek] = useState<'this' | 'last'>('this');
  const goalMinutes = dailyGoalMinutes && dailyGoalMinutes > 0 ? dailyGoalMinutes : 120;

  const now = new Date();
  const validSessions = React.useMemo(() => sessions.filter(countsTowardStats), [sessions]);

  const last30Start = new Date(now);
  last30Start.setHours(0, 0, 0, 0);
  last30Start.setDate(last30Start.getDate() - 29);
  const byDay = React.useMemo(() => minutesByLocalDay(validSessions), [validSessions]);
  // Every total on this page adds up the same whole days.
  const totalMinutesAllTime = [...byDay.values()].reduce((sum, minutes) => sum + minutes, 0);
  const last30Key = localDayKey(last30Start);
  const recentMinutes = [...byDay].reduce((sum, [day, minutes]) => day >= last30Key ? sum + minutes : sum, 0);
  const activeDays = [...byDay.values()].filter((minutes) => minutes > 0).length;
  const streak = streakFromDays(byDay, goalMinutes, now);

  const todayDateStr = localDayKey(now);
  const todayMinutes = byDay.get(todayDateStr) || 0;

  const digest = computeWeeklyDigest(validSessions, week === 'this' ? now : endOfLastWeek(now), tasks, byDay);
  // The goal line always fits, and a longer day still ends inside the chart.
  const chartMinutes = Math.max(goalMinutes * 1.15, ...digest.days.map(day => day.minutes));
  const shownModes = digest.modes.map(mode => {
    const known = modes.find(item => item.id === mode.id);
    return { ...mode, name: known ? modeLabel(known) : modeLabel(mode), color: known?.color || 'var(--section-accent)' };
  });

  // ── App activity (automatic frontmost-app tracker) ──────────────────────
  const samples = activitySamples || [];
  const todayTimeline = timelineByDay(samples, todayDateStr);
  const todayUsage = usageFromTimeline(todayTimeline);
  const todayTrackedMins = todayTimeline.length;
  // Compress the per-minute timeline into same-app runs for one clean strip.
  const todayRuns: { app: string; start: string; end: string; minutes: number }[] = [];
  for (const b of todayTimeline) {
    const last = todayRuns[todayRuns.length - 1];
    if (last && last.app === b.app) {
      last.end = b.start;
      last.minutes += 1;
    } else {
      todayRuns.push({ app: b.app, start: b.start, end: b.start, minutes: 1 });
    }
  }
  const appHue = (app: string) => {
    let h = 0;
    for (let i = 0; i < app.length; i++) h = (h * 31 + app.charCodeAt(i)) % 360;
    return h;
  };

  // ── Distraction autopsy (past 7 days) ──────────────────────────────────
  const weekAgoMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const recentDistractions = (distractions || []).filter((d) => d.t >= weekAgoMs);
  const offenders = (() => {
    const map = new Map<string, { name: string; count: number; lastT: number; modeId?: string; modeName?: string }>();
    for (const d of recentDistractions) {
      const entry = map.get(d.name) || { name: d.name, count: 0, lastT: 0 };
      entry.count += 1;
      if (d.t >= entry.lastT) {
        entry.lastT = d.t;
        entry.modeId = d.modeId;
        entry.modeName = d.modeName;
      }
      map.set(d.name, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count).slice(0, 8);
  })();
  const [blockTargets, setBlockTargets] = useState<Record<string, string>>({});
  const timeAgo = (t: number) => {
    const ago = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto', style: 'short' });
    const mins = Math.max(1, Math.round((Date.now() - t) / 60000));
    return mins < 60 ? ago.format(-mins, 'minute') : mins < 24 * 60 ? ago.format(-Math.floor(mins / 60), 'hour') : ago.format(-Math.floor(mins / 1440), 'day');
  };

  // Format Hours & Minutes
  const formatHoursMins = (mins: number) => {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (language === 'ru') return !h ? `${m} мин` : m ? `${h} ч ${m} мин` : `${h} ч`;
    if (h === 0) return `${m}m`;
    if (m === 0) return `${h}h`;
    return `${h}h ${m}m`;
  };

  return (
    <div className="control-page-flow control-metrics flex-1 flex flex-col min-h-0 max-w-5xl mx-auto w-full mt-[var(--control-page-inset)] scroll-pt-4 select-none overflow-y-auto">
      {/* Header */}
      <div 
        className="window-drag-region flex items-center justify-between pb-2"
      >
        <div className="flex items-center space-x-3">
          <div>
            <h1 
              className="control-page-title"
            >
              {tr("Stats")}
            </h1>
          </div>
        </div>

        {sessions.length > 0 && (
          <button
            onClick={() => {
              if (confirm(language === 'ru' ? `Удалить все сеансы (${sessions.length})? Изменятся время концентрации, серии и время задач. Время старых версий не вычитается.` : `Delete all ${sessions.length} sessions from your history?\n\nFocus time, streaks and the time shown on tasks change too. Sessions from older versions can’t be taken off task times.`)) {
                onClearAllSessions();
              }
            }}
            className="text-xs font-semibold hover:text-rose-500 flex items-center space-x-1.5 cursor-pointer control-bare-button"
            style={{ color: currentTheme.textMuted }}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{tr("Clear History")}</span>
          </button>
        )}
      </div>

      <section className="stats-panel" aria-label={tr("Focus overview")}>
        <div className="stats-hero">
          <div className="stats-hero-numbers">
            <div>
              <strong className="stats-big control-page-title">{formatHoursMins(digest.weekMinutes)}</strong>
              <span className="stats-muted">
                {week === 'this' ? tr("This Week") : tr("Last Week")}
                {digest.deltaPct !== null && ` · ${digest.deltaPct > 0 ? '+' : ''}${digest.deltaPct}${week === 'this' ? tr("% vs this time last week") : tr("% vs the week before")}`}
              </span>
            </div>
            <div>
              <strong className="stats-big control-page-title">{streak}</strong>
              <span className="stats-muted" title={tr("Daily goal met")}>{language === 'ru' ? `${{ one: 'день', few: 'дня' }[new Intl.PluralRules('ru').select(streak) as string] ?? 'дней'} подряд` : streak === 1 ? 'day in a row' : 'days in a row'}</span>
            </div>
          </div>
          <LiquidSegmentedControl aria-label={tr("Week shown")} value={week} onChange={setWeek}
            segments={[{ value: 'last', label: tr("Last Week"), color: 'var(--section-accent)' }, { value: 'this', label: tr("This Week"), color: 'var(--section-accent)' }]} />
        </div>

        <div className="stats-week">
          {digest.days.map(({ key, minutes }, index) => {
            const date = new Date(`${key}T00:00:00`);
            return (
              <div key={index} className="stats-day" role="img" data-today={key === todayDateStr || undefined} data-met={minutes >= goalMinutes || undefined}
                aria-label={`${date.toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' })}: ${formatHoursMins(minutes)}`}>
                <strong>{minutes > 0 && formatHoursMins(minutes)}</strong>
                <span className="stats-bar"><i style={full(minutes / chartMinutes)} /></span>
                <span>{date.toLocaleDateString(locale(), { weekday: 'short' })}</span>
              </div>
            );
          })}
          <div className="stats-goal" aria-hidden="true"><i style={full(goalMinutes / chartMinutes)} /></div>
        </div>

        <div className="stats-goal-row">
          <span>{tr("Today")}: <strong>{formatHoursMins(todayMinutes)}</strong></span>
          <span>{tr("Daily goal")}: <GoalPicker value={goalMinutes} onChange={onChangeDailyGoal} inline /></span>
        </div>
      </section>

      {(digest.sessionsCount > 0 || digest.tasksCompleted > 0) && (
        <section className="stats-panel" aria-labelledby="stats-modes">
          <h2 id="stats-modes" className="control-section-title">{tr("Modes")}</h2>
          {shownModes.length > 0 && (
            <div className="stats-modes">
              {shownModes.map(mode => (
                <div key={mode.id || mode.name} className="stats-mode" style={{ '--mode': mode.color, ...full(mode.minutes / shownModes[0].minutes) } as React.CSSProperties}>
                  <span>{mode.name}</span>
                  <span>{formatHoursMins(mode.minutes)}</span>
                  <i aria-hidden="true" />
                </div>
              ))}
            </div>
          )}
          <dl className="stats-facts">
            {[
              [tr("Sessions"), digest.sessionsCount],
              [tr("Tasks done"), digest.tasksCompleted],
              [tr("Active days"), digest.activeDays],
              ...(digest.bestDay ? [[tr("Best day"), `${digest.bestDay.name}, ${formatHoursMins(digest.bestDay.minutes)}`]] : []),
            ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
        </section>
      )}

      <FocusHeatmap byDay={byDay} goalMinutes={goalMinutes} />
      <dl className="stats-facts">
        <div><dt>{tr("Total focus time")}</dt><dd>{formatHoursMins(totalMinutesAllTime)}</dd></div>
        <div><dt>{tr("Active days")}</dt><dd>{activeDays}</dd></div>
        <div><dt>{tr("Daily average, last 30 days")}</dt><dd>{formatHoursMins(Math.round(recentMinutes / 30))}</dd></div>
      </dl>

      {todayRuns.length > 0 && (
        <section className="stats-panel" aria-labelledby="stats-apps">
          <header>
            <h2 id="stats-apps" className="control-section-title">{tr("App Activity")}</h2>
            <span className="stats-muted">{tr("Today")}, {formatHoursMins(todayTrackedMins)}</span>
          </header>
          <div className="stats-strip">
            {todayRuns.map((run, i) => (
              <span key={`${run.start}-${i}`} style={{ flexGrow: run.minutes, backgroundColor: `hsl(${appHue(run.app)} 65% 55%)` }}
                title={`${run.app} · ${formatTime12h(run.start)}–${formatTime12h(run.end)} (${formatHoursMins(run.minutes)})`} />
            ))}
          </div>
          <ul className="stats-list">
            {todayUsage.slice(0, 6).map((u) => {
              const guess = attributeApp(u.app, tasks, modes);
              const mode = modes.find((m) => m.id === guess.modeId);
              const guessName = (guess.taskId && tasks.find((t) => t.id === guess.taskId)?.title) || (mode && modeLabel(mode));
              return (
                <li key={u.app}>
                  <i className="stats-dot" style={{ backgroundColor: `hsl(${appHue(u.app)} 65% 55%)` }} />
                  <strong>{u.app}</strong>
                  <span className="shrink-0">{formatHoursMins(u.minutes)}</span>
                  {guessName && <span className="stats-muted">{language === 'ru' ? `похоже на «${guessName}»` : `looks like ${guessName}`}</span>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {offenders.length > 0 && (
        <section className="stats-panel" aria-labelledby="stats-distractions">
          <header>
            <h2 id="stats-distractions" className="control-section-title">{tr("What distracted you")}</h2>
            <span className="stats-muted">{tr("past 7 days")}, {recentDistractions.length}×</span>
          </header>
          <ul className="stats-list">
            {offenders.map((o) => {
              const defaultModeId =
                (o.modeId && modes.some((m) => m.id === o.modeId) ? o.modeId : null) ||
                modes[0]?.id ||
                '';
              const targetId = blockTargets[o.name] ?? defaultModeId;
              const target = modes.find((m) => m.id === targetId);
              const blocked = !!target?.blockedApps?.includes(o.name);
              return (
                <li key={o.name} className="stats-distraction">
                  <span><strong>{o.name}</strong> ×{o.count}<small>{timeAgo(o.lastT)}{o.modeName ? `, ${o.modeName}` : ''}</small></span>
                  {onSaveModes && modes.length > 0 && <>
                    <select value={targetId} aria-label={tr("Mode to block this app in")} title={tr("Mode to block this app in")}
                      onChange={(e) => setBlockTargets((prev) => ({ ...prev, [o.name]: e.target.value }))}>
                      {modes.map((m) => <option key={m.id} value={m.id}>{modeLabel(m)}</option>)}
                    </select>
                    <button type="button" className="control-quiet-button" disabled={blocked}
                      aria-label={language === 'ru' ? `Блокировать ${o.name} в выбранном режиме` : `Block ${o.name} in the selected mode`}
                      onClick={() => onSaveModes(modes.map((m) =>
                        m.id === targetId ? { ...m, blockedApps: [...(m.blockedApps || []), o.name] } : m))}>
                      {blocked ? tr("Blocked") : tr("Block")}
                    </button>
                  </>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <SessionArchive
        sessions={sessions}
        totalLabel={validSessions.length ? `${formatHoursMins(totalMinutesAllTime)} ${language === 'ru' ? 'за всё время' : 'focused all time'}` : undefined}
        onDeleteSession={onDeleteSession}
        theme={theme}
      />
    </div>
  );
};

type ArchiveProps = Pick<HistoryViewProps, 'sessions' | 'theme' | 'onDeleteSession'> & { totalLabel?: string };

function SessionArchive({ sessions, theme, onDeleteSession, totalLabel }: ArchiveProps) {
  const currentTheme = THEMES[theme];
  const batchSize = 100;
  const [limit, setLimit] = useState(0);

  return (
    <details
      className="group ui-radius-panel liquid-glass border"
      onToggle={event => setLimit(event.currentTarget.open ? batchSize : 0)}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-6 py-5">
        <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-bold text-sm" style={{ color: currentTheme.textPrimary }}>
            {tr("Session Archive (")}{sessions.length})
          </span>
          {totalLabel && (
            <span className="text-xs" style={{ color: currentTheme.textSecondary }}>
              {totalLabel}
            </span>
          )}
        </span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" style={{ color: currentTheme.textSecondary }} />
      </summary>

      <div className="space-y-2 px-6 pb-6">
        {sessions.slice(0, limit).map((s) => {
          const dateStr = formatDayTime(s.startTime) || tr("Unknown date");
          const extra = Object.values(s.extraCycles ?? {}).reduce((sum, count) => sum + count, 0);

          return (
            <div
              key={s.id}
              className="p-4 ui-radius-panel liquid-glass-card border flex items-center justify-between transition-all"
            >
              <div className="flex items-center space-x-3.5">
                <div className="p-2 ui-radius-control liquid-glass text-[var(--section-accent)]">
                  <DynamicIcon name={s.modeIcon || 'Target'} className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center space-x-2">
                    <span
                      className="font-bold text-sm"
                      style={{ color: currentTheme.textPrimary }}
                    >
                      {s.modeName}
                    </span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                        s.status === 'completed'
                          ? 'bg-emerald-500/20 text-emerald-600'
                          : 'bg-rose-500/20 text-rose-600'
                      }`}
                    >
                      {s.status.toUpperCase()}
                    </span>
                  </div>
                  <span
                    className="text-xs"
                    style={{ color: currentTheme.textSecondary }}
                  >
                    {dateStr} · {s.actualWorkMinutes || (s.actualWorkSeconds ? '<1' : 0)}{tr("m controlled")}
                    {s.plannedWorkMinutes != null && s.actualWorkMinutes < s.plannedWorkMinutes ? ` / ${s.plannedWorkMinutes}m planned` : ''}
                    {s.finishedEarly ? tr(" · finished early") : ''}
                    {extra ? ` · ${extra} extra ${extra === 1 ? 'cycle' : 'cycles'}` : ''}
                    {s.skippedPhases ? ` · ${s.skippedPhases} skipped` : ''}
                    {s.wallMinutes != null ? ` · ${s.wallMinutes}m wall` : ''}
                  </span>
                </div>
              </div>

              <div className="flex items-center space-x-3">
                {s.tasksCompleted !== undefined && s.tasksCompleted > 0 && (
                  <span
                    className="text-xs flex items-center space-x-1"
                    style={{ color: currentTheme.textSecondary }}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    <span>{s.tasksCompleted} {language === 'ru' ? 'задач' : 'tasks'}</span>
                  </span>
                )}

                <button
                  onClick={() => onDeleteSession(s.id)}
                  className="p-1.5 hover:text-rose-500 cursor-pointer ui-radius-control"
                  style={{ color: currentTheme.textMuted }}
                  title={tr("Delete session")}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}

        {limit > 0 && limit < sessions.length && (
          <button type="button" className="control-quiet-button" onClick={() => setLimit(count => count + batchSize)}>
            {tr("Show more sessions")}
          </button>
        )}

        {sessions.length === 0 && (
          <div
            className="py-12 text-center text-xs"
            style={{ color: currentTheme.textMuted }}
          >
            {tr("No control sessions recorded yet. Start your first session to build your streak!")}
          </div>
        )}
      </div>
    </details>
  );
}
