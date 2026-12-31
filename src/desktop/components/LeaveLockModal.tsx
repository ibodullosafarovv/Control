import { tr } from '../language';
import React, { useEffect } from 'react';
import { Sparkles, LogOut, ArrowLeft, Minimize2, Compass, Shield } from 'lucide-react';
import { ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { useModalFocus } from '../hooks/useModalFocus';
import { IS_WINDOWS } from '../services/platform';

interface LeaveLockModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirmLeave: () => void;
  onMinimizeToTray?: () => void;
  theme: ThemeId;
  activeSessionName?: string;
}

const mindfulQuotes = () => [
  tr("Deep work is rare and valuable. Check in with your intention before breaking momentum."),
  tr("Most fleeting distractions pass within a moment. You are in control."),
  tr("Clarity comes from completion. Protect what you started."),
  tr("Your future self will thank you for the control you maintain right now."),
  tr("Take a deep breath and center yourself. Every completed block builds mastery."),
];

export const LeaveLockModal: React.FC<LeaveLockModalProps> = ({
  isOpen,
  onClose,
  onConfirmLeave,
  onMinimizeToTray,
  theme,
  activeSessionName,
}) => {
  const currentTheme = THEMES[theme];
  const isDark = currentTheme.isDark;

  const dialogRef = useModalFocus(isOpen);

  // Random quote per opening
  const [quoteIndex, setQuoteIndex] = React.useState(0);

  useEffect(() => {
    if (isOpen) {
      setQuoteIndex(Math.floor(Math.random() * mindfulQuotes().length));
    }
  }, [isOpen]);

  // Keyboard navigation
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        onConfirmLeave();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, onConfirmLeave]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 select-none">
      {/* Overlay */}
      <div
        onClick={onClose}
        className="absolute inset-0 bg-transparent transition-opacity duration-200"
      />

      {/* Modal Dialog Card */}
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={activeSessionName ? `Exit ${activeSessionName}?` : tr("Exit Control?")}
        className="relative w-full max-w-md p-7 ui-radius-panel border text-center animate-modal-in shadow-2xl z-10 space-y-5"
        style={{
          backgroundColor: isDark ? '#0c0e16' : '#ffffff',
          borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.12)',
        }}
      >
        {/* Top Header Pill */}
        <div className="inline-flex items-center space-x-2 px-3.5 py-1 rounded-full text-xs font-semibold uppercase tracking-wider bg-sky-500/15 border border-sky-500/30 text-sky-400">
          <Shield className="w-3.5 h-3.5" />
          <span>{tr("Exit Control Session")}</span>
        </div>

        {/* Ambient Center Graphic */}
        <div className="relative flex items-center justify-center w-20 h-20 mx-auto my-1">
          <div className="absolute inset-0 rounded-full bg-gradient-to-tr from-sky-500/20 to-rose-500/20 blur-xl animate-pulse" />
          <div 
            className="w-16 h-16 ui-radius-control liquid-glass border flex items-center justify-center shadow-lg relative z-10"
            style={{
              borderColor: isDark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.12)',
            }}
          >
            <Compass className="w-8 h-8 text-sky-400 animate-spin-slow" />
          </div>
        </div>

        {/* Main Headings */}
        <div className="space-y-2">
          <h2 
            className="text-xl font-bold tracking-tight"
            style={{ color: currentTheme.textPrimary }}
          >
            {activeSessionName ? `Exit ${activeSessionName}?` : tr("Exit Control?")}
          </h2>
          <p 
            className="text-xs font-medium leading-relaxed max-w-xs mx-auto px-2"
            style={{ color: currentTheme.textSecondary }}
          >
            “{mindfulQuotes()[quoteIndex]}”
          </p>
        </div>

        {/* Action Buttons: Instant, No Lockouts */}
        <div className="space-y-2.5 pt-2">
          {/* Primary Button: Stay in Flow */}
          <button
            onClick={onClose}
            className="w-full py-3.5 px-5 ui-radius-control font-bold text-sm shadow-lg cursor-pointer flex items-center justify-center space-x-2 group control-filled-button"
            style={{
              backgroundColor: currentTheme.accent,
              color: currentTheme.accentText,
            }}
          >
            <Sparkles className="w-4 h-4 fill-current group-hover:scale-110 transition-transform" />
            <span>{tr("Keep going [Esc]")}</span>
          </button>

          {/* Minimize to Menu Bar (Run in background) */}
          {onMinimizeToTray && (
            <button
              onClick={() => {
                onMinimizeToTray();
                onClose();
              }}
              className="w-full py-3 px-5 ui-radius-control font-semibold text-xs flex items-center justify-center space-x-2 liquid-glass border cursor-pointer"
              style={{ color: currentTheme.textPrimary }}
            >
              <Minimize2 className="w-3.5 h-3.5 text-sky-400" />
              <span>{tr("Minimize to")} {IS_WINDOWS ? tr("system tray") : tr("menu bar")}</span>
            </button>
          )}

          {/* Instant Exit & End Session Button — No time restriction */}
          <button
            onClick={onConfirmLeave}
            className="w-full py-3 px-5 ui-radius-control font-semibold text-xs flex items-center justify-center space-x-2 bg-rose-500/15 border border-rose-500/35 text-rose-500 cursor-pointer shadow-md"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{tr("End session & quit")}</span>
          </button>
        </div>

        <div className="text-[10px] font-mono pt-1" style={{ color: currentTheme.textMuted }}>
          {tr("Distraction blocks & acoustic alarms are safely restored upon exit.")}
        </div>
      </div>
    </div>
  );
};
