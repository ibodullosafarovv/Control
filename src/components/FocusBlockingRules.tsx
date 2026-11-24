import { useState } from 'react';
import { Pencil, Shield } from 'lucide-react';
import type { StudyMode } from '../types';

type BlockingRules = Pick<StudyMode, 'blockingStrategy' | 'blocklist'> &
  Partial<Pick<StudyMode, 'blockedApps' | 'allowlist' | 'allowedApps' |
    'websiteRestrictionMode' | 'appRestrictionMode' | 'isChillMode'>>;

interface FocusBlockingRulesProps {
  mode: string;
  rules: BlockingRules;
  status: string;
  onEdit?: () => void;
}

const previewCount = 3;

export function FocusBlockingRules({ mode, rules, status, onEdit }: FocusBlockingRulesProps) {
  const [expanded, setExpanded] = useState(false);
  const canBlock = rules.blockingStrategy !== 'none' && !rules.isChillMode;
  const appAllowlist = rules.appRestrictionMode === 'allowlist';

  const groups = canBlock ? [
    { label: 'Websites to block', items: rules.blocklist, showEmpty: false },
    { label: appAllowlist ? 'Allowed apps' : 'Apps to block', items: appAllowlist ? rules.allowedApps : rules.blockedApps, showEmpty: appAllowlist },
    ...(appAllowlist && rules.websiteRestrictionMode === 'allowlist'
      ? [{ label: 'Allowed sites in supported browsers', items: rules.allowlist, showEmpty: true }]
      : []),
  ].map(({ label, items, showEmpty }) => ({
    label, showEmpty, items: [...new Set((items ?? []).map(item => item.trim()).filter(Boolean))],
  })).filter(group => group.items.length > 0 || group.showEmpty) : [];

  const hasRules = groups.length > 0;
  const hasMore = groups.some(group => group.items.length > previewCount);

  return (
    <section className="focus-blocking-rules task-session-panel" aria-label="Blocking rules">
      <header className="focus-blocking-heading">
        <span className="focus-shield-icon"><Shield size={17} aria-hidden="true" /></span>
        <div className="focus-blocking-title">
          <h2>Blocking</h2>
          <p>{mode}{onEdit ? ' · Default mode' : ''} · {status}</p>
        </div>
        {onEdit && <button type="button" className="control-quiet-button" onClick={onEdit} aria-label="Edit default mode">
          <Pencil size={14} aria-hidden="true" /> Edit
        </button>}
      </header>
      {!hasRules ? (
        <p className="focus-rules-note">This mode has no blocking rules.</p>
      ) : (
        <>
          <div className="focus-rule-groups">
            {groups.map(({ label, items }) => (
              <div className="focus-rule-group" key={label}>
                <h3>{label}</h3>
                <p key={String(expanded)} className="focus-rule-items">
                  {(expanded ? items : items.slice(0, previewCount)).join(', ') || 'None selected'}
                  {!expanded && items.length > previewCount && <span> · +{items.length - previewCount} more</span>}
                </p>
              </div>
            ))}
          </div>
          {appAllowlist && <p className="focus-rules-note">Other apps are restricted. Control and protected system apps stay available.</p>}
          {hasMore && (
            <button type="button" className="control-quiet-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? 'Show fewer rules' : 'Show all rules'}
            </button>
          )}
        </>
      )}
    </section>
  );
}
