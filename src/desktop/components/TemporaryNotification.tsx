import { tr } from '../language';
import { createPortal } from 'react-dom';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import './TemporaryNotification.css';

interface TemporaryNotificationProps {
  feedback: { type: 'success' | 'info' | 'error'; message: string } | null;
  onDismiss: () => void;
  isDark: boolean;
}

export function TemporaryNotification({ feedback, onDismiss, isDark }: TemporaryNotificationProps) {
  if (!feedback) return null;

  const Icon = feedback.type === 'success' ? CheckCircle2 : feedback.type === 'error' ? AlertCircle : Info;
  return createPortal(
    <div className={`temporary-notification temporary-notification--${isDark ? 'dark' : 'light'} temporary-notification--${feedback.type}`} role="status">
      <Icon className="temporary-notification__icon" aria-hidden="true" />
      <span>{feedback.message}</span>
      <button type="button" onClick={onDismiss} aria-label={tr("Dismiss message")}>
        <X size={15} aria-hidden="true" />
      </button>
    </div>,
    document.body,
  );
}
