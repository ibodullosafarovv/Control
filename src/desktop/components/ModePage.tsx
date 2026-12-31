import { modeLabel, tr } from '../language';
import { useState } from 'react';
import { Check, Copy, Ellipsis, Trash2 } from 'lucide-react';
import type { InstalledAppInfo, ModeFolder, RestrictionMode, StudyMode } from '../types';
import { useAutosave } from '../hooks/useAutosave';
import { appendBlockRules, appRuleName, type BlockSearchResult } from '../services/appSearch';
import { normalizeBlockDomain } from '../services/domains';
import { modeProblem } from '../services/limits';
import { modeLists, startsAllowing } from '../services/modeRules';
import { IS_WINDOWS } from '../services/platform';
import { DynamicIcon } from './DynamicIcon';
import { BackToList, FolderSelect, LookCard } from './Library';
import { under } from './libraryParts';
import type { MenuGroup } from './Menu';
import { ModeRing } from './ModeRing';
import { RuleList } from './RuleList';

export interface ModePageProps {
  mode: StudyMode;
  folders: ModeFolder[];
  installed: InstalledAppInfo[] | null;
  /** A session is running with this mode, so changes reach it at once. */
  inUse: boolean;
  /** The mode that Focus starts with. */
  chosen: boolean;
  onEdit: (patch: Partial<StudyMode>, key?: string) => void;
  onUse: () => void;
  onCopy: () => void;
  /** Missing for the last mode, which has to stay. */
  onDelete?: () => void;
  onMenu: (menu: { label: string; at: { x: number; y: number }; groups: MenuGroup[] }) => void;
  onBack: () => void;
}

/** One mode: what it is called and what it blocks. Everything saves as it changes. */
export function ModePage({ mode, folders, installed, inUse, chosen, onEdit, onUse, onCopy, onDelete, onMenu, onBack }: ModePageProps) {
  const name = useAutosave(modeLabel(mode), text => { if (text.trim()) onEdit({ name: text.trim() }, `${mode.id}:name`); });
  const [styling, setStyling] = useState(false);
  const [hot, setHot] = useState<string | null>(null);
  /** Allowing only a few things closes everything else, so a running session gets that in one go, when asked. */
  const [held, setHeld] = useState<Partial<StudyMode> | null>(null);
  const shown = held ? { ...mode, ...held } : mode;
  const { sites, apps, sitesAllowed, appsAllowed } = modeLists(shown, IS_WINDOWS);
  const color = shown.color || '#38bdf8';
  const saved = modeProblem(mode);

  /** Says why the change could not be made. */
  const edit = (patch: Partial<StudyMode>): string | undefined => {
    const problem = modeProblem({ ...shown, ...patch });
    if (problem && !saved) return problem;
    // Websites can only be blocked on Windows. A mode from a Mac follows that once it is changed here.
    const full = IS_WINDOWS && mode.websiteRestrictionMode === 'allowlist' ? { websiteRestrictionMode: 'blocklist' as const, ...patch } : patch;
    if (held || (inUse && startsAllowing(shown, full))) setHeld({ ...held, ...full });
    else onEdit(full);
    return undefined;
  };
  const add = (rules: BlockSearchResult): string | undefined => {
    if (rules.apps.some(app => appRuleName(app.name).toLowerCase() === 'control')) return tr("Control itself always stays open.");
    const patch: Partial<StudyMode> = {};
    if (sitesAllowed) {
      const domains = rules.domains.map(normalizeBlockDomain).filter(domain => domain && !sites.includes(domain));
      if (domains.length) patch.allowlist = [...sites, ...domains];
    }
    if (appsAllowed) {
      const allowed = rules.apps.map(app => app.path.startsWith('/') ? app.path : appRuleName(app.name.trim())).filter(app => app && !apps.includes(app));
      if (allowed.length) patch.allowedApps = [...apps, ...allowed];
    }
    const blocked = appendBlockRules(shown, { domains: sitesAllowed ? [] : rules.domains, apps: appsAllowed ? [] : rules.apps });
    if (!sitesAllowed && rules.domains.length) patch.blocklist = blocked.blocklist;
    if (!appsAllowed && rules.apps.length) patch.blockedApps = blocked.blockedApps;
    return Object.keys(patch).length ? edit(patch) : undefined;
  };
  const restrict = (field: 'websiteRestrictionMode' | 'appRestrictionMode') => (restriction: RestrictionMode) => {
    if ((shown[field] ?? 'blocklist') !== restriction) edit({ [field]: restriction });
  };
  const safariMissing = sitesAllowed && appsAllowed && !apps.some(app => app.toLowerCase() === 'safari' || app.endsWith('/Safari.app'));

  return (
    <div className="mode-page">
      <header>
        <BackToList label={tr("Modes")} onClick={onBack} />
        <button type="button" id={`look-${mode.id}`} className="mode-look" aria-label={tr("Colour and icon")} title={tr("Colour and icon")} style={{ color }} onClick={() => setStyling(true)}><DynamicIcon name={mode.icon || 'Shield'} size={22} className="" /></button>
        <input type="text" className="mode-name" aria-label={tr("Mode name")} maxLength={120} value={name.value} onChange={event => name.onChange(event.target.value)} onBlur={name.onBlur}
          onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
        <button type="button" className={chosen ? 'control-quiet-button' : 'task-primary-button'} onClick={onUse}>{chosen && <Check size={14} aria-hidden="true" />}{chosen ? tr("Open Focus") : tr("Use for Focus")}</button>
        <button type="button" className="control-icon-button" aria-label={tr("More")} title={tr("More")} aria-haspopup="menu" onClick={event => onMenu({ label: tr("More"), at: under(event), groups: [
          { items: [{ label: tr("Duplicate mode"), icon: <Copy size={14} aria-hidden="true" />, onSelect: onCopy }] },
          { items: onDelete ? [{ label: tr("Delete mode"), icon: <Trash2 size={14} aria-hidden="true" />, danger: true, onSelect: onDelete }] : [] },
        ] })}><Ellipsis size={17} aria-hidden="true" /></button>
      </header>
      {held && (
        <div className="mode-held" role="status">
          <p>{tr("A session is running with this mode. Once you use this, everything that is not on the list closes. Save your work first.")}</p>
          <button type="button" className="task-primary-button" onClick={() => { onEdit(held); setHeld(null); }}>{tr("Use it now")}</button>
          <button type="button" className="control-quiet-button" onClick={() => setHeld(null)}>{tr("Cancel")}</button>
        </div>
      )}
      <div className="mode-parts">
        <div className="mode-side">
          <ModeRing color={color} hot={hot} onHot={setHot}
            items={[...sites.map(site => ({ id: `websites:${site}`, name: site })), ...apps.map(app => ({ id: `apps:${app}`, name: appRuleName(app) }))]}
            label={sitesAllowed === appsAllowed ? sitesAllowed ? tr("allowed") : tr("blocked") : tr("on the lists")} />
          <FolderSelect folders={folders} value={mode.folderId} onChange={folderId => onEdit({ folderId })} />
        </div>
        <div className="mode-lists">
          <RuleList kind="websites" items={sites} restriction={sitesAllowed ? 'allowlist' : 'blocklist'} installed={installed} withApps={!appsAllowed}
            onRestriction={IS_WINDOWS ? undefined : restrict('websiteRestrictionMode')} onAdd={add} hot={hot} onHot={setHot}
            onRemove={site => edit(sitesAllowed ? { allowlist: sites.filter(item => item !== site) } : { blocklist: sites.filter(item => item !== site) })}>
            {sitesAllowed && <p className="rule-note">{sites.length ? tr("Selected websites open in Safari only. Control closes Safari when a tab shows another website, and closes other browsers. Save your work first.") : tr("Add at least one website. Until then, this rule blocks nothing.")}</p>}
          </RuleList>
          <RuleList kind="apps" items={apps} restriction={appsAllowed ? 'allowlist' : 'blocklist'} installed={installed}
            onRestriction={restrict('appRestrictionMode')} onAdd={add} hot={hot} onHot={setHot}
            onRemove={app => edit(appsAllowed ? { allowedApps: apps.filter(item => item !== app) } : { blockedApps: apps.filter(item => item !== app) })}>
            {appsAllowed && <p className="rule-note">{safariMissing ? tr("Safari is not allowed. The website allowlist only checks Safari, so add Safari if you want to use the selected websites.") : tr("Every other app closes while you focus. Control and the system stay open.")}</p>}
          </RuleList>
        </div>
      </div>
      {mode.blockingStrategy === 'none' && <p className="rule-note">{tr("Blocking is off in this mode.")}</p>}
      {saved && <p className="rule-problem" role="alert">{saved}</p>}
      {styling && <LookCard look={mode} anchor={`#look-${mode.id}`} onClose={() => setStyling(false)} onLook={look => onEdit(look, `${mode.id}:look`)} />}
    </div>
  );
}
