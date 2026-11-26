import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, ArrowDownToLine, Inbox, KeyRound, LogOut, RefreshCw, UsersRound } from 'lucide-react';
import icon from '../../icons/icon-64.png';
import { createApi, datesFor, formatDay, type Api, type Report } from './api';
import { DownloadsView, OverviewView, UsersView } from './Dashboard';
import { demoDownloads, demoOverview, demoUsers } from './demo';
import { FeedbackView, ReportDialog } from './Feedback';
import { errorMessage, Modal, QueryStatus, useQuery } from './shared';
import './styles.css';

const views = [
  { name: 'Usage', icon: Activity },
  { name: 'Users', icon: UsersRound },
  { name: 'Downloads', icon: ArrowDownToLine },
  { name: 'Feedback', icon: Inbox },
] as const;
type View = typeof views[number]['name'];
type MetricsView = Exclude<View, 'Feedback'>;
const periods = [7, 30, 90];

function App() {
  const [api, setApi] = useState<Api | null>(null);
  const [view, setView] = useState<View>('Usage');
  const [days, setDays] = useState(7);
  const [refresh, setRefresh] = useState(0);
  const [connecting, setConnecting] = useState(false);
  const [report, setReport] = useState<string | null>(null);
  const [reports, setReports] = useState<ReadonlyMap<string, Report>>(() => new Map());
  const updateReport = useCallback((updated: Report) => {
    setReports(previous => new Map(previous).set(updated.id, updated));
  }, []);
  const dates = useMemo(() => datesFor(days), [days, refresh]);
  const first = dates[0];
  const last = dates[dates.length - 1];

  function changeSession(next: Api | null) {
    setApi(next);
    setReports(new Map());
    setReport(null);
    setConnecting(false);
    setRefresh(count => count + 1);
  }

  return <>
    <header className="topbar">
      <div className="topbar-inner">
        <button className="branding" onClick={() => setView('Usage')} aria-label="Control Analytics home">
          <img src={icon} alt="" />
          <span>Control <span>Analytics</span></span>
        </button>
        <nav className="navigation" aria-label="Analytics">
          {views.map(item => <button key={item.name} aria-current={view === item.name ? 'page' : undefined}
            onClick={() => setView(item.name)}><item.icon size={16} aria-hidden="true" />{item.name}</button>)}
        </nav>
        <div className="connection">
          <span className={`connection-status ${api ? 'live' : ''}`}><i />{api ? 'Connected' : 'Sample data'}</span>
          {api ? <button className="icon-button" aria-label="Disconnect" title="Disconnect" onClick={() => changeSession(null)}><LogOut size={16} /></button>
            : <button className="button connect" onClick={() => setConnecting(true)}><KeyRound size={15} /> Connect</button>}
        </div>
      </div>
    </header>
    <main>
      <div className="page-head">
        <div>
          <h1>{view}</h1>
          <p>{view === 'Feedback' ? 'Review and triage reports sent from Control.' : `${formatDay(first)} – ${formatDay(last)} · UTC`}</p>
        </div>
        <div className="page-actions">
          {view !== 'Feedback' && <div className="segments" role="group" aria-label="Date range">
            {periods.map(period => <button key={period} onClick={() => setDays(period)} aria-pressed={days === period}
              aria-label={`Last ${period} days`}>{period} d</button>)}
          </div>}
          {api && <button className="icon-button refresh" aria-label="Refresh analytics" title="Refresh analytics"
            onClick={() => { setReports(new Map()); setRefresh(value => value + 1); }}><RefreshCw size={17} /></button>}
        </div>
      </div>
      {view === 'Feedback'
        ? <FeedbackView key={refresh} api={api} onReport={setReport} updates={reports} />
        : <MetricsPage key={`${view}-${first}-${last}-${refresh}`} view={view} api={api} dates={dates} onReport={setReport} />}
    </main>
    {connecting && <ConnectDialog onClose={() => setConnecting(false)} onConnect={changeSession} />}
    {report && <ReportDialog key={report} id={report} api={api} onClose={() => setReport(null)} onUpdate={updateReport} />}
  </>;
}

function MetricsPage({ view, api, dates, onReport }: {
  view: MetricsView; api: Api | null; dates: string[]; onReport: (id: string) => void;
}) {
  const first = dates[0];
  const last = dates[dates.length - 1];
  const load = useCallback(async (signal: AbortSignal) => {
    const range = new URLSearchParams({ from: first, to: last }).toString();
    if (view === 'Usage') {
      const [overview, users] = api ? await Promise.all([api.overview(range, signal), api.users(range, signal)])
        : [demoOverview(dates), demoUsers(dates)];
      return { view, overview, users } as const;
    }
    if (view === 'Users') return { view, users: api ? await api.users(range, signal) : demoUsers(dates) } as const;
    return { view, downloads: api ? await api.downloads(range, signal) : demoDownloads(dates) } as const;
  }, [api, view, first, last, dates]);
  const { data, error, retry } = useQuery(load);
  if (!data) return <QueryStatus error={error} retry={retry} />;
  if (data.view === 'Users') return <UsersView data={data.users} />;
  if (data.view === 'Downloads') return <DownloadsView data={data.downloads} />;
  return <OverviewView data={data.overview} users={data.users} dates={dates} onReport={onReport} />;
}

function ConnectDialog({ onClose, onConnect }: { onClose: () => void; onConnect: (api: Api) => void }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function connect(event: FormEvent) {
    event.preventDefault();
    if (!token.trim() || busy) return;
    const api = createApi(token.trim());
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const session = await api.session(controller.signal);
      if (!session.ok) throw new Error('This backend did not authorize the session.');
      if (!controller.signal.aborted) onConnect(api);
    } catch (error) {
      if (!controller.signal.aborted) setError(errorMessage(error));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <Modal title="Connect to Control Analytics" onClose={onClose}>
    <p className="muted">Enter the admin token for this analytics backend.</p>
    <form className="report-form" onSubmit={connect}>
      <label>Admin token<input type="password" autoComplete="off" spellCheck={false} value={token}
        onChange={event => setToken(event.target.value)} autoFocus required /></label>
      <div className="form-actions">
        <span role="alert">{error}</span>
        <button className="button primary" disabled={!token.trim() || busy} type="submit">{busy ? 'Connecting…' : 'Connect'}</button>
      </div>
    </form>
  </Modal>;
}

createRoot(document.getElementById('root')!).render(<App />);
