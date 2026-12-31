import { tr } from '../language';
import { useState } from 'react';
import { ChevronUp, Pencil, Shield } from 'lucide-react';
import type { StudyMode } from '../types';
import { BrandIcon } from './BrandIcon';
import { IS_WINDOWS } from '../services/platform';

type BlockingRules = Pick<StudyMode, 'blockingStrategy' | 'blocklist'> &
  Partial<Pick<StudyMode, 'blockedApps' | 'allowlist' | 'allowedApps' |
    'websiteRestrictionMode' | 'appRestrictionMode' | 'isChillMode'>>;

interface FocusBlockingRulesProps {
  mode?: string;
  rules: BlockingRules;
  active: boolean;
  status?: string;
  onEdit?: () => void;
}

const previewCount = 6;

function FocusRuleTile({ item, websites, bothXHosts }: { item: string; websites: boolean; bothXHosts: boolean }) {
  const [reveal, setReveal] = useState<{ left: boolean; width: number } | null>(null);
  const appName = item.split(/[\\/]/).pop()?.replace(/\.app$/i, '') || item;
  const labels = websites
    ? (bothXHosts && item === 'x.com' ? ['x.com', 'twitter.com'] : [item])
      .map(site => /^[a-z][a-z\d+.-]*:\/\//i.test(site) ? site : `https://${site}`)
    : [appName];
  const name = websites ? item : appName;

  return (
    <span className="focus-rule-preview" data-open={!!reveal}>
      <button type="button" className="focus-rule-tile" aria-label={labels.join(', ')} aria-expanded={!!reveal}
        data-reveal-left={reveal?.left || undefined} style={{ maxWidth: reveal?.width }}
        onClick={event => {
          if (reveal) {
            setReveal(null);
            return;
          }
          const tile = event.currentTarget.getBoundingClientRect();
          const card = event.currentTarget.closest('.focus-blocking-rules')?.getBoundingClientRect();
          const right = (card?.right ?? window.innerWidth) - tile.left - 8;
          const left = tile.right - (card?.left ?? 0) - 8;
          const openLeft = right < 260 && left > right;
          setReveal({ left: openLeft, width: Math.min(300, openLeft ? left : right) });
        }}
        onPointerLeave={event => { if (event.pointerType !== 'touch') setReveal(null); }}
        onBlur={() => setReveal(null)}
        onKeyDown={event => {
          if (reveal && event.key === 'Escape') {
            event.stopPropagation();
            setReveal(null);
          }
        }}>
        <span className="focus-rule-preview-icon" aria-hidden="true">
          <BrandIcon name={name} size={16} fallback="initials" />
        </span>
        {reveal && <span className="focus-rule-details" aria-hidden="true">
          {labels.map(label => <span key={label}>{label}</span>)}
        </span>}
      </button>
    </span>
  );
}

export function FocusBlockingRules({ mode, rules, active, status, onEdit }: FocusBlockingRulesProps) {
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);
  const canBlock = rules.blockingStrategy !== 'none' && !rules.isChillMode;
  const appAllowlist = rules.appRestrictionMode === 'allowlist';

  const groups = canBlock ? [
    { label: tr("Blocked websites"), items: rules.blocklist, showEmpty: false, websites: true },
    { label: appAllowlist ? tr("Allowed apps") : tr("Blocked apps"), items: appAllowlist ? rules.allowedApps : rules.blockedApps, showEmpty: appAllowlist, websites: false },
    ...(!IS_WINDOWS && rules.websiteRestrictionMode === 'allowlist'
      ? [{ label: tr("Allowed sites"), items: rules.allowlist, showEmpty: true, websites: true }]
      : []),
  ].map(({ label, items, showEmpty, websites }) => ({
    label, showEmpty, websites, items: [...new Set((items ?? []).map(item => item.trim()).filter(Boolean))],
  })).filter(group => group.items.length > 0 || group.showEmpty) : [];

  return (
    <section className="focus-blocking-rules task-session-panel" aria-label={tr("Blocking rules")}>
      <header className="focus-blocking-heading">
        <span className="focus-shield-icon"><Shield size={17} aria-hidden="true" /></span>
        <div className="focus-blocking-title">
          <h2 className="control-section-title">{tr("Blocking")}</h2>
          <div className="focus-blocking-mode">
            {mode && <span>{mode}</span>}
            <span className="focus-blocking-status" data-active={active}>
              {status ?? (active ? tr("ON") : tr("OFF"))}
            </span>
          </div>
        </div>
        {onEdit && <button type="button" className="control-quiet-button" onClick={onEdit} aria-label={tr("Edit this mode")}>
          <Pencil size={14} aria-hidden="true" /> {tr("Edit")}
        </button>}
      </header>
      {groups.length === 0 ? (
        <p className="focus-rules-note">{tr("No rules")}</p>
      ) : (
        <div className="focus-rule-groups">
          {groups.map(({ label, items, websites }) => {
            // Both hosts remain configured. The preview needs only one X tile.
            const containsBothXHosts = websites && items.includes('x.com') && items.includes('twitter.com');
            const entries = containsBothXHosts ? items.filter(item => item !== 'twitter.com') : items;
            const expanded = expandedGroups.includes(label);
            return (
              <div className="focus-rule-group" key={label}>
                <h3>{label}</h3>
                {entries.length === 0 ? <p>{tr("None")}</p> : (
                  <div className="focus-rule-items">
                    {(expanded ? entries : entries.slice(0, previewCount)).map(item => (
                      <FocusRuleTile key={item} item={item} websites={websites} bothXHosts={containsBothXHosts} />
                    ))}
                    {entries.length > previewCount && (
                      <button type="button" className="focus-rule-tile" aria-expanded={expanded}
                        aria-label={`${expanded ? tr("Show fewer") : tr("Show all")} ${label.toLowerCase()}`}
                        onClick={() => setExpandedGroups(expanded
                          ? expandedGroups.filter(group => group !== label)
                          : [...expandedGroups, label])}>
                        {expanded ? <ChevronUp size={15} aria-hidden="true" /> : `+${entries.length - previewCount}`}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
