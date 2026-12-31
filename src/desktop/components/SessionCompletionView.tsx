import { language, tr } from '../language';
import React, { useEffect } from 'react';
import confetti from 'canvas-confetti';
import { CheckCircle2, ArrowRight, BarChart3, ListTodo, Sparkles } from 'lucide-react';
import { ControlSession, ThemeId } from '../types';
import { THEMES } from '../styles/themes';

interface SessionCompletionViewProps {
  session: ControlSession;
  onReturnToLauncher: () => void;
  onViewHistory: () => void;
  onViewTasks: () => void;
  theme?: ThemeId;
}

export const SessionCompletionView: React.FC<SessionCompletionViewProps> = ({
  session,
  onReturnToLauncher,
  onViewHistory,
  onViewTasks,
  theme = 'dark',
}) => {
  const currentTheme = THEMES[theme];
  const isDark = currentTheme.isDark;

  const totalTasks = session.tasksTotal || 0;
  const completedTasks = session.tasksCompleted || 0;
  const extraCycles = Object.values(session.extraCycles ?? {}).reduce((sum, count) => sum + count, 0);
  const remainingTasks = Math.max(0, totalTasks - completedTasks);

  // Mount celebration confetti cascade
  const endedEarly = !!session.finishedEarly;
  useEffect(() => {
    if (endedEarly) return;
    confetti({
      particleCount: 65,
      spread: 70,
      origin: { y: 0.6 },
      colors: ['#38bdf8', '#34d399', '#facc15', '#a855f7', '#f43f5e'],
    });
    const t = setTimeout(() => {
      confetti({
        particleCount: 45,
        angle: 60,
        spread: 55,
        origin: { x: 0.1, y: 0.7 },
      });
      confetti({
        particleCount: 45,
        angle: 120,
        spread: 55,
        origin: { x: 0.9, y: 0.7 },
      });
    }, 280);
    return () => clearTimeout(t);
  }, [endedEarly]);

  // Keyboard shortcut listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === 'Escape' || e.code === 'Space') {
        e.preventDefault();
        onReturnToLauncher();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onReturnToLauncher]);

  return (
    <div className="flex-1 flex flex-col justify-center items-center p-8 sm:p-12 max-w-2xl mx-auto w-full select-none text-center">
      {/* Icon Badge */}
      <div className="w-16 h-16 ui-radius-panel liquid-glass-elevated border border-emerald-500/30 flex items-center justify-center text-emerald-500 mb-6 shadow-[0_0_30px_rgba(52,211,153,0.3)]">
        <CheckCircle2 className="w-8 h-8" />
      </div>

      {/* Main Title */}
      <h1 
        className="text-3xl sm:text-4xl font-bold tracking-tight uppercase mb-1"
        style={{ color: currentTheme.textPrimary }}
      >
        {endedEarly ? tr("SESSION ENDED EARLY") : tr("SESSION COMPLETE")}
      </h1>

      <p 
        className="text-xs font-mono mb-8 uppercase tracking-widest"
        style={{ color: currentTheme.textSecondary }}
      >
        {session.modeName}
      </p>

      {/* Clean Liquid Glass Stat Card */}
      <div className="w-full max-w-md liquid-glass-elevated border ui-radius-panel p-6 space-y-4 mb-8 text-left shadow-2xl">
        {/* Minutes Controlled */}
        <div 
          className="flex items-center justify-between border-b pb-3"
          style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
        >
          <span 
            className="text-xs uppercase font-mono"
            style={{ color: currentTheme.textSecondary }}
          >
            {tr("Control Time")}
          </span>
          <span className="text-lg font-bold text-sky-500">
            {session.actualWorkMinutes || (session.actualWorkSeconds ? '<1' : 0)} {language === 'ru' ? 'мин' : 'min'}
          </span>
        </div>

        {extraCycles > 0 && (
          <div className="flex items-center justify-between border-b pb-3"
            style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}>
            <span className="text-xs uppercase font-mono" style={{ color: currentTheme.textSecondary }}>{tr("Extra Cycles")}</span>
            <span className="text-sm font-bold" style={{ color: currentTheme.textPrimary }}>{extraCycles}</span>
          </div>
        )}

        {/* Tasks Completed */}
        {totalTasks > 0 && (
          <>
            <div 
              className="flex items-center justify-between border-b pb-3"
              style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
            >
              <span 
                className="text-xs uppercase font-mono"
                style={{ color: currentTheme.textSecondary }}
              >
                {tr("Task Completion")}
              </span>
              <span className="text-sm font-bold text-emerald-500">
                {completedTasks} / {totalTasks}
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span 
                className="text-xs uppercase font-mono"
                style={{ color: currentTheme.textSecondary }}
              >
                {tr("Remaining In Queue")}
              </span>
              <span 
                className="text-xs font-semibold"
                style={{ color: currentTheme.textPrimary }}
              >
                {remainingTasks}
              </span>
            </div>
          </>
        )}

        {/* Completed Task Titles list */}
        {session.completedTaskTitles && session.completedTaskTitles.length > 0 && (
          <div className="pt-2">
            <span 
              className="text-[11px] font-mono uppercase block mb-1.5 font-semibold"
              style={{ color: currentTheme.textSecondary }}
            >
              {tr("Completed")}
            </span>
            <div className="space-y-1">
              {session.completedTaskTitles.map((t, idx) => (
                <div key={idx} className="flex items-center space-x-2 text-xs font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span 
                    className="truncate"
                    style={{ color: currentTheme.textPrimary }}
                  >
                    {t}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Primary and Secondary Action Buttons */}
      <div className="flex flex-col sm:flex-row items-center gap-3 w-full max-w-md">
        <button
          onClick={onReturnToLauncher}
          className="w-full flex items-center justify-center space-x-2 py-3.5 px-6 ui-radius-control text-xs font-bold shadow-xl cursor-pointer group control-filled-button"
          style={{
            backgroundColor: currentTheme.accent,
            color: currentTheme.accentText,
          }}
        >
          <Sparkles className="w-3.5 h-3.5 group-hover:scale-125 transition-transform" />
          <span>{tr("Back to Focus")}</span>
          <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
        </button>

        <button
          onClick={onViewTasks}
          className="w-full flex items-center justify-center space-x-2 py-3 px-4 ui-radius-control text-xs font-bold liquid-glass border cursor-pointer"
          style={{ color: currentTheme.textPrimary }}
        >
          <ListTodo className="w-3.5 h-3.5" />
          <span>{tr("Tasks")}</span>
        </button>

        <button
          onClick={onViewHistory}
          className="w-full flex items-center justify-center space-x-2 py-3 px-4 ui-radius-control text-xs font-bold liquid-glass border cursor-pointer"
          style={{ color: currentTheme.textPrimary }}
        >
          <BarChart3 className="w-3.5 h-3.5" />
          <span>{tr("History")}</span>
        </button>
      </div>
    </div>
  );
};
