import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Image, Search } from 'lucide-react';
import {
  formatDay, reportPriorities, reportStatuses, reportTypes,
  type Api, type FeedbackType, type Report, type ReportStatus, type ReportUpdates,
} from './api';
import { demoReports } from './demo';
import { errorMessage, Modal, QueryStatus, useQuery } from './shared';

export function FeedbackView({ api, onReport, updates }: {
  api: Api | null; onReport: (id: string) => void; updates: ReadonlyMap<string, Report>;
}) {
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [type, setType] = useState<FeedbackType | ''>('');
  const [status, setStatus] = useState<ReportStatus | ''>('');
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1);
  const filters = new URLSearchParams({ limit: '20' });
  if (query) filters.set('q', query);
  if (type) filters.set('type', type);
  if (status) filters.set('status', status);
  if (cursor) filters.set('cursor', cursor);

  return <div className="dashboard">
    <form className="glass panel filters" onSubmit={event => {
      event.preventDefault();
      setQuery(draft.trim());
      setCursors([]);
    }}>
      <label className="search-field"><Search size={16} /><input aria-label="Search feedback" placeholder="Search feedback" value={draft}
        maxLength={120} onChange={event => setDraft(event.target.value)} /></label>
      <button className="button" type="submit">Search</button>
      <select aria-label="Feedback type" value={type} onChange={event => { setType(event.target.value as FeedbackType | ''); setCursors([]); }}>
        <option value="">All types</option>
        {Object.entries(reportTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <select aria-label="Feedback status" value={status} onChange={event => { setStatus(event.target.value as ReportStatus | ''); setCursors([]); }}>
        <option value="">All statuses</option>
        {Object.entries(reportStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </form>
    <FeedbackList key={filters.toString()} api={api} filters={filters.toString()} updates={updates} onReport={onReport}
      onPrevious={cursors.length ? () => setCursors(cursors.slice(0, -1)) : undefined}
      onNext={next => setCursors([...cursors, next])} />
  </div>;
}

function FeedbackList({ api, filters, updates, onReport, onPrevious, onNext }: {
  api: Api | null; filters: string; updates: ReadonlyMap<string, Report>; onReport: (id: string) => void;
  onPrevious?: () => void; onNext: (cursor: string) => void;
}) {
  const load = useCallback(async (signal: AbortSignal) => {
    if (api) return api.reports(filters, signal);
    const params = new URLSearchParams(filters);
    const query = (params.get('q') ?? '').toLowerCase();
    const items = demoReports.filter(report =>
      (!params.has('status') || params.get('status') === report.status)
      && (!params.has('type') || params.get('type') === report.type)
      && `${report.subject} ${report.description}`.toLowerCase().includes(query));
    return { items, nextCursor: null };
  }, [api, filters]);
  const { data, error, retry } = useQuery(load);
  if (!data) return <QueryStatus error={error} retry={retry} />;
  const status = new URLSearchParams(filters).get('status');
  const items = data.items.map(report => updates.get(report.id) ?? report)
    .filter(report => !status || status === report.status);

  return <section className="glass panel feedback-list">
    <h2>Reports</h2>
    {items.length === 0 ? <p className="muted empty-inline">No reports match these filters.</p> :
      <div className="table-scroll"><table>
        <thead><tr><th>Subject</th><th>Type</th><th>Status</th><th>Priority</th><th>Received</th></tr></thead>
        <tbody>{items.map(report => <tr key={report.id}>
          <td><button className="event-link report-link" onClick={() => onReport(report.id)}>
            {report.unread && <span className="unread-dot" aria-label="Unread" />} {report.subject}
          </button></td>
          <td>{reportTypes[report.type]}</td><td><span className="badge">{reportStatuses[report.status]}</span></td>
          <td>{reportPriorities[report.priority]}</td><td><time dateTime={report.createdAt}>{formatDay(report.createdAt)}</time></td>
        </tr>)}</tbody>
      </table></div>}
    {(onPrevious || data.nextCursor) && <div className="pagination">
      <button className="button" disabled={!onPrevious} onClick={onPrevious}><ChevronLeft size={16} /> Previous</button>
      <button className="button" disabled={!data.nextCursor} onClick={() => data.nextCursor && onNext(data.nextCursor)}>Next <ChevronRight size={16} /></button>
    </div>}
  </section>;
}

export function ReportDialog({ id, api, onClose, onUpdate }: {
  id: string; api: Api | null; onClose: () => void; onUpdate: (report: Report) => void;
}) {
  const load = useCallback(async (signal: AbortSignal) => {
    const report = api ? (await api.report(id, signal)).report : demoReports.find(item => item.id === id);
    if (!report) throw new Error('Report not found.');
    if (api && !signal.aborted) onUpdate(report);
    return report;
  }, [id, api, onUpdate]);
  const { data, error, retry } = useQuery(load);
  return <Modal title="Feedback report" onClose={onClose}>
    {data ? <ReportDetail report={data} api={api} onUpdate={onUpdate} /> : <QueryStatus error={error} retry={retry} />}
  </Modal>;
}

function ReportDetail({ report, api, onUpdate }: { report: Report; api: Api | null; onUpdate: (report: Report) => void }) {
  const initial: ReportUpdates = { status: report.status, priority: report.priority, internalNotes: report.internalNotes };
  const [updates, setUpdates] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [attachment, setAttachment] = useState('');
  const [attachmentError, setAttachmentError] = useState('');
  const [loadingAttachment, setLoadingAttachment] = useState(false);
  const pending = useRef<AbortController>(null);
  const pendingAttachment = useRef<AbortController>(null);
  useEffect(() => () => {
    pending.current?.abort();
    pendingAttachment.current?.abort();
  }, []);
  useEffect(() => () => { if (attachment) URL.revokeObjectURL(attachment); }, [attachment]);
  const dirty = updates.status !== saved.status || updates.priority !== saved.priority || updates.internalNotes !== saved.internalNotes;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!api || !dirty || saving) return;
    const controller = new AbortController();
    pending.current = controller;
    setSaving(true);
    setFeedback('');
    try {
      const { report: updated } = await api.saveReport(report.id, updates, controller.signal);
      if (controller.signal.aborted) return;
      const values = { status: updated.status, priority: updated.priority, internalNotes: updated.internalNotes };
      setSaved(values);
      setUpdates(values);
      onUpdate(updated);
      setFeedback('Changes saved.');
    } catch (error) {
      if (!controller.signal.aborted) setFeedback(errorMessage(error));
    } finally {
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  async function loadAttachment() {
    if (!api || loadingAttachment) return;
    const controller = new AbortController();
    pendingAttachment.current = controller;
    setLoadingAttachment(true);
    setAttachmentError('');
    try {
      const file = await api.attachment(report.id, controller.signal);
      if (!controller.signal.aborted) setAttachment(URL.createObjectURL(file));
    } catch (error) {
      if (!controller.signal.aborted) setAttachmentError(errorMessage(error));
    } finally {
      if (!controller.signal.aborted) setLoadingAttachment(false);
    }
  }

  return <>
    <div className="report-meta"><span className="badge">{reportTypes[report.type]}</span><span>{formatDay(report.createdAt)}</span>
      {report.appVersion && <span>Control {report.appVersion}</span>}</div>
    <h3>{report.subject}</h3>
    <p className="report-description">{report.description}</p>
    {report.contactEmail && <p className="muted">Contact · {report.contactEmail}</p>}
    {report.hasAttachment && api && <div className="attachment">
      {attachment ? <img src={attachment} alt="Screenshot attached to the feedback report" /> :
        <button className="button" disabled={loadingAttachment} onClick={loadAttachment}><Image size={16} />
          {loadingAttachment ? 'Loading screenshot…' : 'View screenshot'}
        </button>}
      {attachmentError && <p role="alert">{attachmentError}</p>}
    </div>}
    <form className="report-form" onSubmit={save}>
      <div className="form-row">
        <label><span id="report-status-label">Status</span><select aria-labelledby="report-status-label" value={updates.status} disabled={!api || saving} onChange={event => setUpdates({ ...updates, status: event.target.value as Report['status'] })}>
          {Object.entries(reportStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label><span id="report-priority-label">Priority</span><select aria-labelledby="report-priority-label" value={updates.priority} disabled={!api || saving} onChange={event => setUpdates({ ...updates, priority: event.target.value as Report['priority'] })}>
          {Object.entries(reportPriorities).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      </div>
      {api && <>
        <label>Internal notes<textarea rows={3} maxLength={20000} disabled={saving} value={updates.internalNotes}
          onChange={event => setUpdates({ ...updates, internalNotes: event.target.value })} /></label>
        <div className="form-actions"><span role="status">{feedback}</span>
          <button className="button primary" type="submit" disabled={!dirty || saving}>{saving ? 'Saving…' : 'Save changes'}</button>
        </div>
      </>}
    </form>
  </>;
}
