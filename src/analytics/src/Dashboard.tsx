import { useState, type ReactNode } from 'react';
import {
  Activity as ActivityIcon, ArrowDownToLine, ArrowUpRight, CalendarDays, ChevronDown,
  CircleDot, Clock3, Inbox, PackageCheck, UsersRound,
} from 'lucide-react';
import { formatDay, number, reportTypes, type Count, type Downloads, type Overview, type Users } from './api';

import { LiquidSegmentedControl } from '../../desktop/components/LiquidSegmentedControl';

const activityModes = [
  { value: 'Installs', label: 'Installs', color: 'var(--teal)' },
  { value: 'Active devices', label: 'Devices', color: 'var(--blue)' },
  { value: 'Activity events', label: 'Events', color: 'var(--purple)' },
] as const;
type ActivityMode = typeof activityModes[number]['value'];

export function Metric({ label, value, icon, tone = 'mint', featured = false }: {
  label: string; value: number; icon: ReactNode; tone?: string; featured?: boolean;
}) {
  return <div className={`metric glass ${tone}${featured ? ' featured' : ''}`}>
    <div><strong>{number.format(value)}</strong><span>{label}</span></div>
    <span className="metric-icon" aria-hidden="true">{icon}</span>
  </div>;
}

export function Breakdown({ title, items, tone = 'mint' }: { title: string; items: Count[]; tone?: string }) {
  const max = Math.max(1, ...items.map(item => item.count));
  return <section className={`glass panel breakdown ${tone}`}>
    <h2>{title}</h2>
    {items.length === 0 && <p className="muted empty-inline">No data yet.</p>}
    {items.slice(0, 6).map(item => <div className="breakdown-row" key={item.name}>
      <div><span title={item.name}>{item.name || 'Unknown'}</span><span>{number.format(item.count)}</span></div>
      <svg className="meter" viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden="true">
        <rect className="meter-track" width="100" height="5" />
        <rect className="meter-fill" width={100 * item.count / max} height="5" />
      </svg>
    </div>)}
  </section>;
}

function Chart({ dates, values, bars = false }: { dates: string[]; values: number[]; bars?: boolean }) {
  const [selected, setSelected] = useState<number | null>(null);
  const peak = Math.max(0, ...values);
  const max = Math.max(1, peak);
  const width = 1000;
  const height = 144;
  const step = width / dates.length;
  const x = (index: number) => (index + 0.5) * step;
  const y = (index: number) => height - 4 - values[index] / max * (height - 24);
  const active = selected ?? values.length - 1;
  const path = values.reduce((line, _, index) => {
    if (index === 0) return `M ${x(0)} ${y(0)}`;
    const mid = (x(index - 1) + x(index)) / 2;
    return `${line} C ${mid} ${y(index - 1)}, ${mid} ${y(index)}, ${x(index)} ${y(index)}`;
  }, '');
  const count = Math.min(dates.length, 5);
  const labels = Array.from({ length: count }, (_, index) => Math.round(index * (dates.length - 1) / (count - 1)));
  return <>
    <div className="chart-summary" aria-live="off">
      <strong>{number.format(values[active])}</strong> <span>{formatDay(dates[active])} · UTC</span>
    </div>
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img"
      aria-label={`Daily values from ${formatDay(dates[0])} to ${formatDay(dates.at(-1)!)}. Peak ${peak}.`}
      onPointerMove={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        setSelected(Math.max(0, Math.min(values.length - 1, Math.floor((event.clientX - rect.left) / rect.width * values.length))));
      }}
      onPointerLeave={() => setSelected(null)}>
      <defs>
        {!bars && <linearGradient id="chart-area" x2="0" y2="1">
          <stop stopColor="var(--accent)" stopOpacity=".27" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>}
      </defs>
      {[24, 62, 101, 140].map(line => <line key={line} className="chart-grid" x1="0" x2={width} y1={line} y2={line} />)}
      {bars ? values.map((value, index) => value > 0 && <rect key={dates[index]} x={x(index) - step * 0.28}
        y={y(index)} width={step * 0.56} height={height - 4 - y(index)} rx="2" fill="var(--accent)" />)
        : <>
          <path d={`${path} V ${height - 4} H ${x(0)} Z`} fill="url(#chart-area)" />
          <path className="chart-line-glow" d={path} fill="none" stroke="var(--accent)" vectorEffect="non-scaling-stroke" />
          <path className="chart-line" d={path} fill="none" stroke="var(--accent)" vectorEffect="non-scaling-stroke" />
          <circle cx={x(active)} cy={y(active)} r="4" fill="var(--accent)" />
        </>}
      {selected !== null && <line className="chart-marker" x1={x(active)} x2={x(active)} y1="12" y2={height - 4} />}
    </svg>
    <div className="axis" aria-hidden="true">{labels.map(index => <span key={dates[index]}>{formatDay(dates[index])}</span>)}</div>
  </>;
}

export function OverviewView({ data, users, dates, onReport }: {
  data: Overview; users: Users; dates: string[]; onReport: (id: string) => void;
}) {
  const [mode, setMode] = useState<ActivityMode>('Active devices');
  const [expanded, setExpanded] = useState(false);
  const installs = new Map(data.installActivity.map(item => [item.day, item.count]));
  const activity = new Map(data.activity.map(item => [item.day, item]));
  const installValues = dates.map(day => installs.get(day) ?? 0);
  const values = mode === 'Installs' ? installValues : dates.map(day =>
    (mode === 'Active devices' ? activity.get(day)?.installations : activity.get(day)?.events) ?? 0);
  return <div className="dashboard">
    <div className="metric-grid">
      <Metric label="Active today" value={data.dailyActive} icon={<ActivityIcon />} tone="cyan" featured />
      <Metric label="Active · 7 days" value={data.weeklyActive} icon={<UsersRound />} tone="violet" />
      <Metric label="Active · 30 days" value={data.monthlyActive} icon={<CalendarDays />} tone="cyan" />
      <Metric label="Downloads" value={data.downloads} icon={<ArrowDownToLine />} tone="mint" />
      <Metric label="Installs" value={data.installations} icon={<PackageCheck />} tone="mint" />
      <Metric label="Open reports" value={data.openReports} icon={<Inbox />} tone="coral" />
    </div>
    <section className={`glass panel trend ${mode === 'Installs' ? 'mint' : mode === 'Active devices' ? 'cyan' : 'violet'}`}>
      <div className="panel-head">
        <div><h2>Activity over time</h2><p className="panel-subtitle">{mode === 'Installs' ? 'New installs' : mode}</p></div>
        <LiquidSegmentedControl className="chart-pill" segments={activityModes} value={mode}
          onChange={setMode} aria-label="Chart metric" />
      </div>
      {values.some(Boolean) ? <Chart key={mode} dates={dates} values={values} /> :
        <p className="chart-empty">No {mode.toLowerCase()} recorded in this date range.</p>}
    </section>
    <div className="breakdown-grid">
      <Breakdown title="App versions" items={users.appVersions} />
      <Breakdown title="Operating systems" items={users.macOSVersions} tone="cyan" />
      <Breakdown title="Feedback by type" tone="amber" items={data.reportsByType.map(item => ({ name: reportTypes[item.type], count: item.count }))} />
    </div>
    <button className="quiet details-toggle" aria-expanded={expanded} aria-controls="usage-details" onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Hide details' : 'Show details'} <ChevronDown size={14} />
    </button>
    {expanded && <div className="dashboard" id="usage-details">
      <section className="glass panel trend install-chart mint">
        <h2>Installs by day</h2>
        {installValues.some(Boolean) ? <Chart dates={dates} values={installValues} bars /> :
          <p className="chart-empty">No installs recorded in this date range.</p>}
      </section>
      <div className="breakdown-grid details-grid">
        <Breakdown title="Chip architecture" items={users.architectures} tone="violet" />
        <section className="glass panel">
          <h2>Recent activity</h2>
          {data.recent.length === 0 && <p className="muted empty-inline">No recent activity.</p>}
          <ul className="event-list">{data.recent.slice(0, 6).map((item, index) => <li key={`${item.at}-${index}`}>
            {item.kind === 'report'
              ? <button className="event-link" onClick={() => onReport(item.label)}><Inbox size={15} /> Feedback submitted <ArrowUpRight size={13} /></button>
              : <span><PackageCheck size={15} /> Install {item.label && `· ${item.label}`}</span>}
            <time dateTime={item.at}>{formatDay(item.at)}</time>
          </li>)}</ul>
        </section>
      </div>
    </div>}
  </div>;
}

export function UsersView({ data }: { data: Users }) {
  return <div className="dashboard">
    <div className="summary-grid">
      <Metric label="Tracked installations" value={data.totalInstallations} icon={<UsersRound />} tone="violet" featured />
      <Metric label="First seen in range" value={data.newInstallations} icon={<CircleDot />} tone="cyan" />
      <Metric label="First seen outside range" value={data.returningInstallations} icon={<Clock3 />} tone="violet" />
    </div>
    <div className="breakdown-grid">
      <Breakdown title="App versions" items={data.appVersions} />
      <Breakdown title="Operating systems" items={data.macOSVersions} tone="cyan" />
      <Breakdown title="Chip architecture" items={data.architectures} tone="amber" />
    </div>
  </div>;
}

export function DownloadsView({ data }: { data: Downloads }) {
  return <div className="dashboard">
    <div className="summary-grid">
      <Metric label="Download requests" value={data.requests} icon={<ArrowDownToLine />} featured />
      <Metric label="Confirmed installs" value={data.confirmedInstalls} icon={<PackageCheck />} tone="cyan" />
    </div>
    <div className="breakdown-grid">
      <Breakdown title="Referrers" items={data.referrers} />
      <Breakdown title="Versions" items={data.versions} tone="cyan" />
      <Breakdown title="Platforms" items={data.platforms} tone="amber" />
    </div>
    <section className="glass panel"><h2>Download history</h2>
      {data.history.length === 0 ? <p className="muted empty-inline">No download events in this range.</p> :
        <div className="table-scroll"><table>
          <thead><tr><th>Event</th><th>Version</th><th>Platform</th><th>Channel</th><th>Date</th></tr></thead>
          <tbody>{data.history.map((item, index) => <tr key={`${item.at}-${index}`}>
            <td>{item.kind === 'install' ? 'Install' : 'Download'}</td>
            <td>{item.appVersion || '—'}</td><td>{item.platform || '—'}</td><td>{item.channel || '—'}</td>
            <td><time dateTime={item.at}>{formatDay(item.at)}</time></td>
          </tr>)}</tbody>
        </table></div>}
    </section>
  </div>;
}
