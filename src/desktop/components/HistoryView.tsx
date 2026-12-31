import { language, tr } from '../language';
import { GoalPicker } from './TimePicker';
import React, { useState } from 'react';
import { CheckCircle2, ChevronDown, Trash2, Calendar, MonitorSmartphone, ShieldAlert, Clock3, TrendingUp, Target, Flame } from 'lucide-react';
import { ActivitySample, DistractionEvent, ControlSession, StudyMode, TaskItem, ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { DynamicIcon } from './DynamicIcon';
import { FocusHeatmap } from './FocusHeatmap';
import { streakFromDays, computeWeeklyDigest, countsTowardStats, localDayKey, minutesByLocalDay, focusMinutes } from '../services/progress';
import { formatDayTime } from '../services/formatDate';
import { formatTime12h } from '../services/calendarGrid';
import { attributeApp, timelineByDay, usageFromTimeline } from '../services/activity';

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
  const isDark = currentTheme.isDark;
  const goalMinutes = dailyGoalMinutes && dailyGoalMinutes > 0 ? dailyGoalMinutes : 120;

  const now = new Date();
  const validSessions = React.useMemo(() => sessions.filter(countsTowardStats), [sessions]);

  const totalMinutesAllTime = Math.round(validSessions.reduce((acc, s) => acc + focusMinutes(s), 0));

  const last30Start = new Date(now);
  last30Start.setHours(0, 0, 0, 0);
  last30Start.setDate(last30Start.getDate() - 29);
  const byDay = minutesByLocalDay(validSessions);
  const last30Key = localDayKey(last30Start);
  const recentMinutes = [...byDay].reduce((sum, [day, minutes]) => day >= last30Key ? sum + minutes : sum, 0);
  const activeDays = [...byDay.values()].filter((minutes) => minutes > 0).length;
  const streak = streakFromDays(byDay, goalMinutes, now);

  const todayDateStr = localDayKey(now);
  const todayMinutes = byDay.get(todayDateStr) || 0;

  // Monday-to-Sunday review of the current week.
  const digest = computeWeeklyDigest(validSessions, now, tasks, byDay);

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
    const mins = Math.max(1, Math.round((Date.now() - t) / 60000));
    if (mins < 60) return `${mins}m ago`;
    const h = Math.floor(mins / 60);
    if (h < 24) return `${h}h ago`;
    return `${Math.floor(h / 24)}d ago`;
  };

  // Format Hours & Minutes
  const formatHoursMins = (mins: number) => {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (language === 'ru') return h ? `${h} ч ${m} мин` : `${m} мин`;
    if (h === 0) return `${m}m`;
    return `${h}h ${m}m`;
  };

  return (
    <div className="control-page-flow control-metrics flex-1 flex flex-col min-h-0 max-w-5xl mx-auto w-full mt-[var(--control-page-inset)] scroll-pt-4 select-none overflow-y-auto">
      {/* Header */}
      <div 
        className="window-drag-region flex items-center justify-between pb-6 border-b"
        style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
      >
        <div className="flex items-center space-x-3">
          <div>
            <h1 
              className="control-page-title"
            >
              {tr("History & Stats")}
            </h1>
          </div>
        </div>

        {sessions.length > 0 && (
          <button
            onClick={() => {
              if (confirm(language === 'ru' ? `Удалить все сеансы (${sessions.length})? Действие необратимо. Изменятся время концентрации, серии и время задач. Время старых версий не вычитается.` : `Delete all ${sessions.length} sessions from your history?\n\nThis can’t be undone. Focus time, streaks and the time shown on tasks change too. Sessions from older versions can’t be taken off task times.`)) {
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

      <section className="p-5 ui-radius-panel liquid-glass-card border" aria-label={tr("Focus overview")}>
        <h2 className="control-section-title mb-5">{tr("Overview")}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-5">
          <div className="flex gap-3 min-w-0">
            <Clock3 className="w-5 h-5 shrink-0 text-[var(--section-accent)]" />
            <div className="min-w-0">
              <div className="text-xs" style={{ color: currentTheme.textSecondary }}>{tr("Total focus time")}</div>
              <div className="control-metric-value control-overall-focus-value">{formatHoursMins(totalMinutesAllTime)}</div>
              <div className="text-xs" style={{ color: currentTheme.textMuted }}>{tr("Lifetime")}</div>
            </div>
          </div>
          <div className="flex gap-3 min-w-0 sm:border-l sm:pl-5" style={{ borderColor: currentTheme.border }}>
            <TrendingUp className="w-5 h-5 shrink-0 text-[var(--section-accent)]" />
            <div className="min-w-0">
              <div className="text-xs" style={{ color: currentTheme.textSecondary }}>{tr("Daily average")}</div>
              <div className="control-metric-value">{formatHoursMins(Math.round(recentMinutes / 30))}</div>
              <div className="text-xs" style={{ color: currentTheme.textMuted }}>{tr("Last 30 days")}</div>
            </div>
          </div>
          <div className="flex gap-3 min-w-0 sm:border-l sm:pl-5" style={{ borderColor: currentTheme.border }}>
            <Calendar className="w-5 h-5 shrink-0 text-[var(--section-accent)]" />
            <div className="min-w-0">
              <div className="text-xs" style={{ color: currentTheme.textSecondary }}>{tr("Active days")}</div>
              <div className="control-metric-value">{activeDays}</div>
              <div className="text-xs" style={{ color: currentTheme.textMuted }}>{tr("Lifetime")}</div>
            </div>
          </div>
          <div className="flex gap-3 min-w-0 sm:border-l sm:pl-5" style={{ borderColor: currentTheme.border }}>
            <Flame className="w-5 h-5 shrink-0 text-[var(--section-accent)]" />
            <div className="min-w-0">
              <div className="text-xs" style={{ color: currentTheme.textSecondary }}>{tr("Current streak")}</div>
              <div className="control-metric-value">{streak} {language === 'ru' ? 'дн.' : streak === 1 ? 'day' : 'days'}</div>
              <div className="text-xs" style={{ color: currentTheme.textMuted }}>{tr("Daily goal met")}</div>
            </div>
          </div>
        </div>
        <div className="mt-5 pt-4 border-t space-y-2" style={{ borderColor: currentTheme.border }}>
          <div className="flex items-center justify-between gap-3 text-xs font-semibold">
            <span className="flex items-center gap-2"><Target className="w-4 h-4" />{tr("Daily goal")}</span>
            <div className="flex items-center gap-1">
              <span>{todayMinutes} /</span>
              <GoalPicker value={goalMinutes} onChange={onChangeDailyGoal} inline />
            </div>
          </div>
          <div className="h-2.5 rounded-full overflow-hidden" style={{ backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }} role="progressbar" aria-label={tr("Daily focus goal")} aria-valuemin={0} aria-valuemax={goalMinutes} aria-valuenow={Math.min(todayMinutes, goalMinutes)}>
            <div className="h-full rounded-full" style={{ width: `${Math.min(100, Math.round((todayMinutes / goalMinutes) * 100))}%`, backgroundColor: 'var(--section-accent)' }} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: currentTheme.textMuted }}>
            <span>{todayMinutes >= goalMinutes ? tr("Daily goal met") : language === 'ru' ? `Осталось ${goalMinutes - todayMinutes} мин` : `${goalMinutes - todayMinutes} minutes remaining`}</span>
            <span>{Math.round((todayMinutes / goalMinutes) * 100)}%</span>
          </div>
        </div>
      </section>

      <FocusHeatmap byDay={byDay} goalMinutes={goalMinutes} />

      {/* Weekly Review Digest */}
      {(digest.sessionsCount > 0 || digest.tasksCompleted > 0 || digest.deltaPct !== null) && (
        <div className="p-6 ui-radius-panel liquid-glass border space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <Calendar className="w-4 h-4 text-[var(--section-accent)]" />
              <span
                className="font-bold text-sm"
                style={{ color: currentTheme.textPrimary }}
              >
                {tr("This Week")}
              </span>
            </div>
            {digest.deltaPct !== null && (
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                  digest.deltaPct >= 0
                    ? 'bg-emerald-500/15 text-emerald-500'
                    : 'bg-amber-500/15 text-amber-500'
                }`}
              >
                {digest.deltaPct > 0 ? '+' : ''}{digest.deltaPct}{tr("% vs this time last week")}
              </span>
            )}
          </div>

          <div className="flex items-end space-x-2">
            <span className="control-metric-value text-[var(--section-accent)]">
              {formatHoursMins(digest.weekMinutes)}
            </span>
            <span
              className="text-[11px] pb-1.5"
              style={{ color: currentTheme.textMuted }}
            >
              {language === 'ru' ? `Сеансов: ${digest.sessionsCount} · Дней: ${digest.activeDays}/7` : <>{digest.sessionsCount} {digest.sessionsCount === 1 ? 'session' : 'sessions'} · {digest.activeDays}/7 days</>}
            </span>
          </div>

          {(digest.sessionsCount > 0 || digest.tasksCompleted > 0) && (
            <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {[
                { label: tr("Tasks done"), value: String(digest.tasksCompleted) },
                { label: tr("Best day"), value: digest.bestDay ? `${digest.bestDay.name.split(' ')[0]} · ${formatHoursMins(digest.bestDay.minutes)}` : '—' },
                { label: tr("Top mode"), value: digest.topMode ? `${digest.topMode.name} · ${formatHoursMins(digest.topMode.minutes)}` : '—' },
              ].map((stat) => (
                <div key={stat.label} className="min-w-0 space-y-0.5">
                  <dt
                    className="text-[10px] uppercase tracking-wider font-semibold block"
                    style={{ color: currentTheme.textSecondary }}
                  >
                    {stat.label}
                  </dt>
                  <dd
                    className="text-sm font-bold block truncate"
                    style={{ color: currentTheme.textPrimary }}
                    title={stat.value}
                  >
                    {stat.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}

      {/* App Activity (automatic time tracking) */}
      {todayRuns.length > 0 && (
        <div className="p-6 ui-radius-panel liquid-glass border space-y-4">
          <div className="flex items-center space-x-2">
            <MonitorSmartphone className="w-4 h-4 text-[var(--section-accent)]" />
            <span className="font-bold text-sm" style={{ color: currentTheme.textPrimary }}>
              {tr("App Activity")}
            </span>
          </div>

          <div
            className="flex h-3 rounded-full overflow-hidden gap-px"
            style={{ backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)' }}
          >
            {todayRuns.map((run, i) => (
              <span
                key={`${run.start}-${i}`}
                className="h-full block"
                style={{
                  flexGrow: run.minutes,
                  flexBasis: 0,
                  backgroundColor: `hsl(${appHue(run.app)} 65% 55%)`,
                }}
                title={`${run.app} · ${formatTime12h(run.start)}–${formatTime12h(run.end)} (${run.minutes}m)`}
              />
            ))}
          </div>
          <div className="space-y-1.5">
            {todayUsage.slice(0, 6).map((u) => {
              const guess = attributeApp(u.app, tasks, modes);
              const guessName =
                (guess.taskId && tasks.find((t) => t.id === guess.taskId)?.title) ||
                (guess.modeId && modes.find((m) => m.id === guess.modeId)?.name) ||
                null;
              return (
                <div key={u.app} className="flex items-center gap-2.5">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: `hsl(${appHue(u.app)} 65% 55%)` }}
                  />
                  <span className="text-xs font-bold truncate w-32 shrink-0" style={{ color: currentTheme.textPrimary }}>
                    {u.app}
                  </span>
                  <span
                    className="text-[11px] shrink-0 w-12 text-right"
                    style={{ color: currentTheme.textSecondary }}
                  >
                    {u.minutes}m
                  </span>
                  <span className="text-[11px] truncate" style={{ color: currentTheme.textMuted }}>
                    {guessName ? `looks like: ${guessName}` : ''}
                  </span>
                </div>
              );
            })}
          </div>
          <span className="text-[11px] block" style={{ color: currentTheme.textMuted }}>
            {todayTrackedMins}{tr("m tracked today across")} {todayUsage.length} {todayUsage.length === 1 ? 'app' : 'apps'}
          </span>
        </div>
      )}

      {/* Distraction Autopsy */}
      {offenders.length > 0 && (
        <div className="p-6 ui-radius-panel liquid-glass border space-y-4">
          <div className="flex items-center space-x-2">
            <ShieldAlert className="w-4 h-4 text-rose-500" />
            <span className="font-bold text-sm" style={{ color: currentTheme.textPrimary }}>
              {tr("Distraction Autopsy")}
            </span>
            <span className="text-[11px]" style={{ color: currentTheme.textMuted }}>
              {tr("past 7 days")}
            </span>
          </div>

          <p className="text-xs" style={{ color: currentTheme.textSecondary }}>
            {tr("Shield terminated")} <span className="font-bold" style={{ color: currentTheme.textPrimary }}>{recentDistractions.length}</span> app
            {recentDistractions.length === 1 ? '' : 's'} {tr("mid-control this week:")}
          </p>
          <div className="space-y-2">
            {offenders.map((o) => {
              const defaultModeId =
                (o.modeId && modes.some((m) => m.id === o.modeId) ? o.modeId : null) ||
                modes[0]?.id ||
                '';
              const targetId = blockTargets[o.name] ?? defaultModeId;
              return (
                <div key={o.name} className="p-3 ui-radius-panel liquid-glass-card border flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <span className="text-xs font-bold block truncate" style={{ color: currentTheme.textPrimary }}>
                      {o.name} <span className="font-mono text-rose-500">×{o.count}</span>
                    </span>
                    <span className="text-[11px] block" style={{ color: currentTheme.textMuted }}>
                      {tr("last caught")} {timeAgo(o.lastT)}{o.modeName ? ` during ${o.modeName}` : ''}
                    </span>
                  </div>
                  {onSaveModes && modes.length > 0 && (
                    <span className="flex items-center gap-1.5 shrink-0">
                      <select
                        value={targetId}
                        onChange={(e) => setBlockTargets((prev) => ({ ...prev, [o.name]: e.target.value }))}
                        className="px-2 py-1.5 ui-radius-control liquid-glass-input text-[11px] outline-none cursor-pointer max-w-[110px]"
                        style={{ color: currentTheme.textPrimary }}
                        title={tr("Mode to block this app in")}
                      >
                        {modes.map((m) => (
                          <option key={m.id} value={m.id}>{m.name}</option>
                        ))}
                      </select>
                      <button
                        onClick={() => {
                          const mode = modes.find((m) => m.id === targetId);
                          if (!mode || (mode.blockedApps || []).includes(o.name)) return;
                          onSaveModes(modes.map((m) =>
                            m.id === mode.id ? { ...m, blockedApps: [...(m.blockedApps || []), o.name] } : m
                          ));
                        }}
                        className="px-2.5 py-1.5 ui-radius-control text-[11px] font-bold cursor-pointer control-filled-button"
                        style={{ backgroundColor: currentTheme.accent, color: currentTheme.accentText }}
                        title={`Block ${o.name} in the selected mode`}
                      >
                        {tr("Block")}
                      </button>
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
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
