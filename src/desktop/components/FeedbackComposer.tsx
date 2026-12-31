import { tr } from '../language';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle, Bug, CheckCircle2, Lightbulb, Loader2, MessageSquare, Paperclip, Send, X,
} from 'lucide-react';
import type { FeedbackSubmitResult, FeedbackType, ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { useModalFocus } from '../hooks/useModalFocus';
import {
  encodeFileAsBase64, FEEDBACK_TYPES, formatBytes, INSTALLATION_ID_PATTERN,
  MAX_DESCRIPTION_LENGTH, MAX_SUBJECT_LENGTH, validateComposer,
} from '../services/feedbackComposer';
import type { ComposerErrors, ComposerScreenshot } from '../services/feedbackComposer';
import './FeedbackComposer.css';
import './SettingsPalette.css';
import { LiquidSegmentedControl } from './LiquidSegmentedControl';

interface SelectedScreenshot extends ComposerScreenshot {
  base64: string;
}

interface FeedbackComposerProps {
  isOpen: boolean;
  onClose: () => void;
  theme: ThemeId;
  installationId?: string;
}

type SubmitState = 'idle' | 'loading' | 'success' | 'error';

const TYPE_ICONS = { bug: Bug, feature: Lightbulb, general: MessageSquare } as const;

export const FeedbackComposer: React.FC<FeedbackComposerProps> = ({ isOpen, onClose, theme, installationId }) => {
  const currentTheme = THEMES[theme];
  const dialogRef = useModalFocus(isOpen);
  const installationIdRef = useRef(installationId);
  installationIdRef.current = installationId;

  const [type, setType] = useState<FeedbackType>('bug');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [screenshot, setScreenshot] = useState<SelectedScreenshot | null>(null);
  const [includeDiagnostics, setIncludeDiagnostics] = useState(false);
  const [localInstallationId, setLocalInstallationId] = useState('');
  const [errors, setErrors] = useState<ComposerErrors>({});
  const [status, setStatus] = useState<SubmitState>('idle');
  const [result, setResult] = useState<FeedbackSubmitResult | null>(null);

  const resetForm = useCallback(() => {
    setType('bug');
    setSubject('');
    setDescription('');
    setContactEmail('');
    setScreenshot(null);
    setIncludeDiagnostics(false);
    setErrors({});
    setStatus('idle');
    setResult(null);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    resetForm();
    // Reuse an existing ID only. A new random ID is created on submit, so
    // simply opening the composer never stores an identifier.
    const existing = installationIdRef.current;
    setLocalInstallationId(existing && INSTALLATION_ID_PATTERN.test(existing) ? existing : '');
  }, [isOpen, resetForm]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const handleScreenshot = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    event.target.value = ''; // allow choosing the same file again after a retry
    if (!file) {
      setScreenshot(null);
      setErrors((prev) => ({ ...prev, screenshot: undefined }));
      return;
    }
    const meta = { name: file.name, size: file.size, mimeType: file.type };
    const screenshotError = validateComposer({ type, subject, description, contactEmail, screenshot: meta }).screenshot;
    if (screenshotError) {
      setScreenshot(null);
      setErrors((prev) => ({ ...prev, screenshot: screenshotError }));
      return;
    }
    try {
      const base64 = await encodeFileAsBase64(file);
      setScreenshot({ ...meta, base64 });
      setErrors((prev) => ({ ...prev, screenshot: undefined }));
    } catch {
      setScreenshot(null);
      setErrors((prev) => ({ ...prev, screenshot: tr("Could not read that image. Try another file.") }));
    }
  };

  const handleSubmit = async () => {
    const nextErrors = validateComposer({
      type,
      subject,
      description,
      contactEmail,
      screenshot: screenshot ? { name: screenshot.name, size: screenshot.size, mimeType: screenshot.mimeType } : null,
    });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    const api = window.controlAPI;
    if (!api?.submitFeedback || !api.getInstallationId) {
      setStatus('error');
      setResult({ success: false, error: tr("Feedback is only available in the Control app.") });
      return;
    }
    setStatus('loading');
    setResult(null);
    try {
      const existingId = INSTALLATION_ID_PATTERN.test(localInstallationId) ? localInstallationId : '';
      let id = existingId;
      // Only diagnostics need an installation ID. Do not create one solely
      // because the user opened the composer or submitted a private report.
      if (includeDiagnostics && !id) {
        const generated = await api.getInstallationId();
        id = generated && INSTALLATION_ID_PATTERN.test(generated) ? generated : '';
        if (id) setLocalInstallationId(id);
      }
      if (includeDiagnostics && !id) {
        setStatus('error');
        setResult({ success: false, error: tr("Feedback is only available in the Control app.") });
        return;
      }
      const response = await api.submitFeedback({
        type,
        subject: subject.trim(),
        description: description.trim(),
        contactEmail: contactEmail.trim(),
        includeDiagnostics,
        theme,
        installationId: id,
        ...(screenshot ? {
          screenshotBase64: screenshot.base64,
          screenshotMimeType: screenshot.mimeType,
        } : {}),
      });
      setResult(response);
      setStatus(response.success ? 'success' : 'error');
    } catch {
      setStatus('error');
      setResult({ success: false, error: tr("Feedback could not be sent. Check your connection and try again.") });
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="feedback-backdrop"
      onMouseDown={(event) => { if (event.target === event.currentTarget && status !== 'loading') onClose(); }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={tr("Send feedback")}
        className="feedback-dialog liquid-glass ui-radius-panel border"
      >
        <header className="feedback-header">
          <div className="feedback-title-wrap">
            <span className="feedback-icon"><MessageSquare size={16} /></span>
            <div>
              <h2 style={{ color: currentTheme.textPrimary }}>{tr("Send feedback")}</h2>
              <p style={{ color: currentTheme.textSecondary }}>
                {tr("Bug reports and ideas go straight to the Control team.")}
              </p>
            </div>
          </div>
          <button type="button" className="control-quiet-button feedback-close" onClick={onClose} aria-label={tr("Close feedback")}>
            <X size={16} />
          </button>
        </header>

        {status === 'success' ? (
          <div className="feedback-state feedback-state-success" role="status">
            <CheckCircle2 size={26} />
            <h3>{tr("Thanks for helping improve Control.")}</h3>
            <p>{tr("Your report was sent. We read every one.")}</p>
            {result?.id && <p className="feedback-report-id">{tr("Report ID:")} <code>{result.id}</code></p>}
            <div className="feedback-actions">
              <button type="button" className="control-quiet-button" onClick={resetForm}>{tr("Send another")}</button>
              <button type="button" className="task-primary-button" onClick={onClose}>{tr("Done")}</button>
            </div>
          </div>
        ) : (
          <div className="feedback-body">
            <fieldset className="feedback-fieldset">
              <legend>{tr("What is this?")}</legend>
              <LiquidSegmentedControl
                className="feedback-segmented"
                aria-label={tr("Feedback type")}
                value={type}
                onChange={setType}
                segments={FEEDBACK_TYPES.map(item => {
                  const Icon = TYPE_ICONS[item];
                  return {
                    value: item,
                    label: item === 'bug' ? tr("Bug") : item === 'feature' ? tr("Feature") : tr("General"),
                    color: item === 'bug' ? 'var(--settings-coral)' : item === 'feature' ? 'var(--settings-amber)' : 'var(--settings-blue)',
                    icon: <Icon size={14} />,
                  };
                })}
              />
              {errors.type && <p className="feedback-error" role="alert">{errors.type}</p>}
            </fieldset>

            <label className="feedback-field">
              <span>{tr("Subject")}</span>
              <input
                type="text"
                value={subject}
                maxLength={MAX_SUBJECT_LENGTH}
                data-dialog-initial-focus
                aria-invalid={!!errors.subject}
                placeholder={tr("A short summary")}
                onChange={(event) => setSubject(event.target.value)}
              />
              {errors.subject && <small className="feedback-error" role="alert">{errors.subject}</small>}
            </label>

            <label className="feedback-field">
              <span>{tr("Description")}</span>
              <textarea
                value={description}
                rows={5}
                maxLength={MAX_DESCRIPTION_LENGTH}
                aria-invalid={!!errors.description}
                placeholder={tr("What happened, or what would you like to see?")}
                onChange={(event) => setDescription(event.target.value)}
              />
              {errors.description && <small className="feedback-error" role="alert">{errors.description}</small>}
            </label>

            <label className="feedback-field">
              <span>{tr("Contact email")} <em>optional</em></span>
              <input
                type="email"
                value={contactEmail}
                maxLength={254}
                aria-invalid={!!errors.contactEmail}
                placeholder={tr("Only if you want a reply")}
                onChange={(event) => setContactEmail(event.target.value)}
              />
              {errors.contactEmail && <small className="feedback-error" role="alert">{errors.contactEmail}</small>}
            </label>

            <div className="feedback-field">
              <label className="feedback-attachment" htmlFor="feedback-screenshot">
                <Paperclip size={14} />
                <span>{screenshot ? screenshot.name : tr("Attach a screenshot (optional)")}</span>
                {screenshot && <small>{formatBytes(screenshot.size)}</small>}
                <span className="feedback-attachment-choose">{tr("Choose image")}</span>
              </label>
              <input
                id="feedback-screenshot"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(event) => { void handleScreenshot(event); }}
              />
              {errors.screenshot && <small className="feedback-error" role="alert">{errors.screenshot}</small>}
            </div>

            <label className="feedback-diagnostics">
              <input
                type="checkbox"
                checked={includeDiagnostics}
                onChange={(event) => setIncludeDiagnostics(event.target.checked)}
              />
              <span>
                <strong>{tr("Include sanitized diagnostics")}</strong>
                <small>{tr("App version, OS release, architecture, locale, theme, and a random install ID. No file contents.")}</small>
              </span>
            </label>

            <div className="feedback-privacy">
              <strong>{tr("Privacy")}</strong>
              <p>
                {tr("Sent with every report: your type, subject, description, optional email, and app version. Diagnostics are sent only when you check the box; a screenshot is sent only when you attach one.")}
              </p>
              <p>
                {tr("Never sent: task names, notes, browsing history, blocked sites, calendar contents, tokens, or secrets.")}
              </p>
            </div>

            {status === 'error' && (
              <div className="feedback-state feedback-state-error" role="alert">
                <AlertCircle size={16} />
                <span>
                  {result?.rateLimited
                    ? tr("You’ve sent several reports recently. Please try again in a few minutes.")
                    : (result?.error || tr("Feedback could not be sent. Check your connection and try again."))}
                </span>
                <button type="button" className="control-quiet-button" onClick={() => { void handleSubmit(); }}>{tr("Retry")}</button>
              </div>
            )}

            <div className="feedback-actions">
              <button type="button" className="control-quiet-button" onClick={onClose} disabled={status === 'loading'}>{tr("Cancel")}</button>
              <button
                type="button"
                className="task-primary-button"
                aria-busy={status === 'loading'}
                disabled={status === 'loading'}
                onClick={() => { void handleSubmit(); }}
              >
                {status === 'loading' ? <Loader2 size={15} className="feedback-spin" /> : <Send size={15} />}
                {status === 'loading' ? tr("Sending…") : tr("Send feedback")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
