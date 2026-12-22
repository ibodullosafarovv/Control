import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, CheckCircle2, Flag, KeyRound, LogOut, Search } from 'lucide-react';
import { LiquidSegmentedControl } from '../../desktop/components/LiquidSegmentedControl';
import { createApi, reportTypes, submitReport, type Api } from './api';
import { errorMessage, Modal } from './shared';

const appearances = [
  { value: 'light', label: 'Light', color: 'var(--blue)' },
  { value: 'dark', label: 'Dark', color: 'var(--purple)' },
] as const;

export type Appearance = typeof appearances[number]['value'];

export function SettingsDialog({ appearance, api, onAppearance, onClose, onConnect }: {
  appearance: Appearance; api: Api | null; onAppearance: (appearance: Appearance) => void;
  onClose: () => void; onConnect: (api: Api | null) => void;
}) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function connect(event: FormEvent) {
    event.preventDefault();
    if (!token.trim() || busy) return;
    const next = createApi(token.trim());
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const session = await next.session(controller.signal);
      if (!session.ok) throw new Error('This backend did not authorize the session.');
      if (!controller.signal.aborted) onConnect(next);
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <Modal title="Analytics settings" onClose={onClose}>
    <div className="settings-row">
      <div><h3>Appearance</h3><p>Choose a color mode for this browser.</p></div>
      <LiquidSegmentedControl segments={appearances} value={appearance} onChange={onAppearance} aria-label="Appearance" />
    </div>
    <div className="settings-row">
      <div><h3>Backend access</h3><p>{api ? 'Connected to the analytics backend.' : 'Sign in with your analytics admin token.'}</p></div>
      {api && <button className="button" onClick={() => onConnect(null)}><LogOut size={15} /> Disconnect</button>}
    </div>
    {!api && <form className="report-form" onSubmit={connect}>
      <label>Admin token<input type="password" autoComplete="off" spellCheck={false} value={token}
        onChange={event => setToken(event.target.value)} required /></label>
      <div className="form-actions">
        <span role="alert">{error}</span>
        <button className="button primary" disabled={!token.trim() || busy} type="submit">
          <KeyRound size={15} />{busy ? 'Connecting…' : 'Connect'}
        </button>
      </div>
    </form>}
  </Modal>;
}

export function SearchDialog<View extends string>({ views, onPage, onSearch, onClose }: {
  views: readonly View[]; onPage: (view: View) => void; onSearch: (query: string) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const text = query.trim();
  const matches = views.filter(view => view.toLowerCase().includes(text.toLowerCase()));
  return <Modal title="Search" onClose={onClose}>
    <form className="quick-search" onSubmit={event => {
      event.preventDefault();
      if (text) onSearch(text);
    }}>
      <label className="search-field"><Search size={16} /><input autoFocus aria-label="Search pages or reports"
        placeholder="Search pages or reports" maxLength={120} value={query} onChange={event => setQuery(event.target.value)} /></label>
      <div className="quick-results">
        {matches.map(view => <button key={view} className="quick-result" type="button" onClick={() => onPage(view)}>
          {view}<ArrowRight size={15} />
        </button>)}
        {text && <button className="quick-result" type="submit"><span>Search reports for “{text}”</span><ArrowRight size={15} /></button>}
      </div>
    </form>
  </Modal>;
}

export function CreateReportDialog({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const screenshot = form.get('screenshot');
    if (screenshot instanceof File && screenshot.size > 5 * 1024 * 1024) {
      setError('Choose a screenshot smaller than 5 MB.');
      return;
    }
    if (!screenshot || (screenshot instanceof File && !screenshot.size)) form.delete('screenshot');
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      await submitReport(form, controller.signal);
      if (!controller.signal.aborted) {
        setSent(true);
        onSent();
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <Modal title="Send a report" onClose={onClose}>
    {sent ? <div className="report-sent" role="status"><CheckCircle2 size={25} /><p>Report sent.</p>
      <button className="button primary" onClick={onClose}>Done</button>
    </div> : <form className="report-form" onSubmit={send}>
      <label>Type<select name="type" defaultValue="bug">
        {Object.entries(reportTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Subject<input name="subject" maxLength={120} required /></label>
      <label>Description<textarea name="description" rows={4} maxLength={10000} required /></label>
      <label>Screenshot <small>Optional · PNG, JPEG, or WebP · 5 MB</small>
        <input name="screenshot" type="file" accept="image/png,image/jpeg,image/webp" />
      </label>
      <div className="form-actions">
        <span role="alert">{error}</span>
        <button className="button primary" type="submit" disabled={busy}><Flag size={15} />{busy ? 'Sending…' : 'Send report'}</button>
      </div>
    </form>}
  </Modal>;
}
