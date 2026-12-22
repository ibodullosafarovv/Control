import { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, ArrowDownToLine, Flag, Inbox, KeyRound, RefreshCw, Search, Settings, UsersRound } from 'lucide-react';
import { LiquidSegmentedControl } from '../../desktop/components/LiquidSegmentedControl';
import icon from '../../assets/icons/icon-64.png';
import { datesFor, formatDay, type Api, type Report } from './api';
import { DownloadsView, OverviewView, UsersView } from './Dashboard';
import { FeedbackView, ReportDialog } from './Feedback';
import { QueryStatus, useQuery } from './shared';
import { CreateReportDialog, SearchDialog, SettingsDialog, type Appearance } from './ToolbarDialogs';
import './styles.css';

const views = [
  { value: 'Usage', label: 'Usage', color: 'var(--blue)', icon: <Activity size={15} /> },
  { value: 'Users', label: 'Users', color: 'var(--purple)', icon: <UsersRound size={15} /> },
  { value: 'Downloads', label: 'Downloads', color: 'var(--teal)', icon: <ArrowDownToLine size={15} /> },
  { value: 'Feedback', label: 'Feedback', color: 'var(--rose)', icon: <Inbox size={15} /> },
] as const;
type View = typeof views[number]['value'];
type MetricsView = Exclude<View, 'Feedback'>;
const periods = [7, 30, 90].map(value => ({ value, label: `${value} days`, color: 'var(--section-accent)' }));
const viewNames = views.map(view => view.value);

function App() {
  const [api, setApi] = useState<Api | null>(null);
  const [view, setView] = useState<View>('Usage');
  const [days, setDays] = useState(7);
  const [refresh, setRefresh] = useState(0);
  const [dialog, setDialog] = useState<'settings' | 'search' | 'create-report' | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const [reportQuery, setReportQuery] = useState('');
  const [appearance, setAppearance] = useState<Appearance>(() => localStorage.getItem('control-analytics-appearance') === 'dark' ? 'dark' : 'light');
  const [reports, setReports] = useState<ReadonlyMap<string, Report>>(() => new Map());
  const updateReport = useCallback((updated: Report) => {
    setReports(previous => new Map(previous).set(updated.id, updated));
  }, []);
  const dates = useMemo(() => datesFor(days), [days, refresh]);
  const first = dates[0];
  const last = dates[dates.length - 1];
  const page = views.find(item => item.value === view)!;

  useEffect(() => {
    document.documentElement.dataset.themeMode = appearance;
    document.documentElement.dataset.theme = appearance;
    localStorage.setItem('control-analytics-appearance', appearance);
  }, [appearance]);

  useEffect(() => {
    function openSearch(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k' || dialog || report) return;
      event.preventDefault();
      setDialog('search');
    }
    window.addEventListener('keydown', openSearch);
    return () => window.removeEventListener('keydown', openSearch);
  }, [dialog, report]);

  function reload() {
    setReports(new Map());
    setRefresh(count => count + 1);
  }

  function changeSession(next: Api | null) {
    setApi(next);
    setReport(null);
    setDialog(null);
    reload();
  }

  function navigate(next: View) {
    setView(next);
    setReportQuery('');
  }

  return <div className="analytics-app" data-section={view.toLowerCase()}>
    <header className="topbar">
      <div className="topbar-inner">
        <button className="branding" onClick={() => navigate('Usage')} aria-label="Control Analytics home">
          <img src={icon} alt="" />
          <span>Control <span>Analytics</span></span>
        </button>
        <LiquidSegmentedControl navigation className="navigation" segments={views} value={view} onChange={navigate} aria-label="Analytics navigation" />
        <div className="toolbar-actions">
          <div className="toolbar-group">
            <button className="toolbar-button" onClick={() => setDialog('search')} aria-label="Search" title="Search (⌘K)">
              <Search size={16} />
            </button>
            <button className="toolbar-button" onClick={() => setDialog('settings')} aria-label="Settings" title="Settings">
              <Settings size={16} />
            </button>
          </div>
          <button className="toolbar-button report-action" onClick={() => setDialog('create-report')} aria-label="Send a report" title="Send a report">
            <Flag size={16} />
          </button>
        </div>
      </div>
    </header>
    <main>
      <div className="page-head">
        <div className="page-title">
          <span className="section-icon" aria-hidden="true">{page.icon}</span>
          <div>
            <h1>{view}</h1>
            <p>{view === 'Feedback' ? 'Reports from Control' : `${formatDay(first)} – ${formatDay(last)} · UTC`}</p>
          </div>
        </div>
        <div className="page-actions">
          {view !== 'Feedback' && <LiquidSegmentedControl className="range-pill" segments={periods} value={days}
            onChange={setDays} aria-label="Date range" />}
          {api && <button className="icon-button refresh" aria-label="Refresh analytics" title="Refresh analytics"
            onClick={reload}><RefreshCw size={16} /></button>}
        </div>
      </div>
      {!api ? <section className="glass panel access-panel">
        <span className="section-icon"><KeyRound size={23} /></span>
        <h2>Connect your backend</h2>
        <p>Enter your admin token to view live Control analytics.</p>
        <button className="button primary" onClick={() => setDialog('settings')}>Connect backend</button>
      </section> : view === 'Feedback'
        ? <FeedbackView key={`${reportQuery}-${refresh}`} initialQuery={reportQuery} api={api} onReport={setReport} updates={reports} />
        : <MetricsPage key={`${view}-${first}-${last}-${refresh}`} view={view} api={api} dates={dates} onReport={setReport} />}
    </main>
    {dialog === 'settings' && <SettingsDialog appearance={appearance} onAppearance={setAppearance} api={api}
      onClose={() => setDialog(null)} onConnect={changeSession} />}
    {dialog === 'search' && <SearchDialog views={viewNames} onClose={() => setDialog(null)}
      onPage={name => { navigate(name); setDialog(null); }}
      onSearch={query => { setView('Feedback'); setReportQuery(query); setDialog(null); }} />}
    {dialog === 'create-report' && <CreateReportDialog onClose={() => setDialog(null)} onSent={reload} />}
    {report && api && <ReportDialog key={report} id={report} api={api} onClose={() => setReport(null)} onUpdate={updateReport} />}
  </div>;
}

function MetricsPage({ view, api, dates, onReport }: {
  view: MetricsView; api: Api; dates: string[]; onReport: (id: string) => void;
}) {
  const first = dates[0];
  const last = dates[dates.length - 1];
  const load = useCallback(async (signal: AbortSignal) => {
    const range = new URLSearchParams({ from: first, to: last }).toString();
    if (view === 'Usage') {
      const [overview, users] = await Promise.all([api.overview(range, signal), api.users(range, signal)]);
      return { view, overview, users } as const;
    }
    if (view === 'Users') return { view, users: await api.users(range, signal) } as const;
    return { view, downloads: await api.downloads(range, signal) } as const;
  }, [api, view, first, last]);
  const { data, error, retry } = useQuery(load);
  if (!data) return <QueryStatus error={error} retry={retry} />;
  if (data.view === 'Users') return <UsersView data={data.users} />;
  if (data.view === 'Downloads') return <DownloadsView data={data.downloads} />;
  return <OverviewView data={data.overview} users={data.users} dates={dates} onReport={onReport} />;
}

createRoot(document.getElementById('root')!).render(<App />);
