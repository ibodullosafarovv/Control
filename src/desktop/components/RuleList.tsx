import { language, tr } from '../language';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import type { InstalledAppInfo, RestrictionMode } from '../types';
import { appForRule, appRuleName, findBlockingService, matchApps, serviceRules, suggestDomains, type BlockSearchResult } from '../services/appSearch';
import { isValidDomain, normalizeBlockDomain } from '../services/domains';
import { isAppName } from '../services/limits';
import { BrandIcon } from './BrandIcon';

const icons = new Map<string, Promise<string>>();
const iconOf = (path: string) => {
  let icon = icons.get(path);
  if (!icon) icons.set(path, icon = window.controlAPI?.installedAppIcon?.(path).catch(() => '') ?? Promise.resolve(''));
  return icon;
};

/** The app's own icon, read once it comes into view. Until then, and without one, its logo or initials. */
function AppIcon({ name, path }: { name: string; path?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [icon, setIcon] = useState('');
  useEffect(() => {
    if (!path) return;
    let gone = false;
    const seen = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      seen.disconnect();
      void iconOf(path).then(value => { if (!gone) setIcon(value); });
    });
    seen.observe(ref.current!);
    return () => { gone = true; seen.disconnect(); };
  }, [path]);
  return <span ref={ref} className="rule-icon" aria-hidden="true">{icon ? <img src={icon} alt="" /> : <BrandIcon name={name} size={15} fallback="initials" />}</span>;
}

interface Option { id: string; name: string; note?: string; path?: string; rules: BlockSearchResult }

interface RuleListProps {
  kind: 'websites' | 'apps';
  items: string[];
  restriction: RestrictionMode;
  /** Null while they are being looked up. */
  installed: InstalledAppInfo[] | null;
  /** Without it, the list can only block. */
  onRestriction?: (restriction: RestrictionMode) => void;
  /** Says why something could not be added. */
  onAdd: (rules: BlockSearchResult) => string | undefined;
  onRemove: (item: string) => void;
  /** Adding a known service here also brings its app. */
  withApps?: boolean;
  hot: string | null;
  onHot: (id: string | null) => void;
  children?: ReactNode;
}

/** The websites or the apps of a mode, with one field to add more. */
export function RuleList({ kind, items, restriction, installed, onRestriction, onAdd, onRemove, withApps, hot, onHot, children }: RuleListProps) {
  const sites = kind === 'websites';
  const id = useId();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [problem, setProblem] = useState('');
  const options = useRef<HTMLUListElement>(null);
  const apps = installed ?? [];
  const has = (item: string) => items.some(rule => rule.toLowerCase() === item.toLowerCase());

  const find = (): Option[] => {
    const query = text.trim();
    if (sites) {
      const service = findBlockingService(query);
      const rules = service && serviceRules(service, withApps ? apps : []);
      return [
        ...(service && rules ? [{ id: service.name, name: service.name, rules,
          note: `${language === 'ru' ? `сайтов: ${rules.domains.length}` : `${rules.domains.length} websites`}${rules.apps.length ? ` · ${tr("app")}` : ''}` }] : []),
        ...suggestDomains(query).filter(domain => !has(domain)).map(domain => ({ id: domain, name: domain, rules: { apps: [], domains: [domain] } })),
      ];
    }
    const chosen = new Set(items.map(item => appForRule(item, apps)?.path));
    const found = matchApps(apps, query).filter(app => !chosen.has(app.path));
    const typed = query && isAppName(query) && !has(query) && !matchApps(apps, query).some(app => app.name.toLowerCase() === query.toLowerCase());
    return [
      ...found.map(app => ({ id: app.path, name: app.name, path: app.path, rules: { apps: [app], domains: [] } })),
      ...(typed ? [{ id: 'typed', name: language === 'ru' ? `Добавить «${query}»` : `Add “${query}”`, rules: { apps: [{ name: query, path: query }], domains: [] } }] : []),
    ];
  };
  const shown = open ? find() : [];
  const at = Math.min(active, shown.length - 1);

  const add = (rules: BlockSearchResult) => {
    const refused = onAdd(rules);
    setProblem(refused ?? '');
    if (refused) return;
    setText('');
    setActive(0);
    // Several apps are often picked in a row.
    setOpen(!sites);
  };
  const move = (step: number) => {
    setOpen(true);
    const next = (Math.max(at, 0) + (open ? step : 0) + shown.length) % (shown.length || 1);
    setActive(next);
    options.current?.children[next]?.scrollIntoView({ block: 'nearest' });
  };
  const looking = !sites && open && installed === null;

  return (
    <section className="rule-list" aria-labelledby={`${id}-name`}>
      <header>
        <h2 id={`${id}-name`}>{sites ? tr("Websites") : tr("Apps")}</h2>
        {onRestriction && (
          <div className="rule-switch" role="group" aria-label={sites ? tr("Websites") : tr("Apps")}>
            <button type="button" aria-pressed={restriction !== 'allowlist'} onClick={() => onRestriction('blocklist')}>{tr("Block these")}</button>
            <button type="button" aria-pressed={restriction === 'allowlist'} onClick={() => onRestriction('allowlist')}>{tr("Allow only these")}</button>
          </div>
        )}
      </header>
      <div className="rule-add">
        <Plus size={15} aria-hidden="true" />
        <input type="text" role="combobox" aria-expanded={shown.length > 0} aria-controls={`${id}-options`} aria-autocomplete="list"
          aria-activedescendant={shown.length ? `${id}-${at}` : undefined} aria-invalid={!!problem || undefined}
          aria-label={sites ? tr("Add a website") : tr("Add an app")} placeholder={sites ? tr("Add a website") : tr("Add an app")}
          autoComplete="off" autoCapitalize="off" spellCheck={false} value={text}
          onChange={event => { setText(event.target.value); setActive(0); setProblem(''); setOpen(true); }}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={() => { setOpen(false); setProblem(''); }}
          onKeyDown={event => {
            if (event.key === 'ArrowDown') { event.preventDefault(); move(1); }
            if (event.key === 'ArrowUp') { event.preventDefault(); move(-1); }
            if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); }
            if (event.key !== 'Enter' || !text.trim() && !open) return;
            event.preventDefault();
            const domain = sites ? normalizeBlockDomain(text) : '';
            if (domain && has(domain)) setProblem(language === 'ru' ? `${domain} уже в списке.` : `${domain} is already on the list.`);
            else if (shown[at] && (text.trim() || active > 0)) add(shown[at].rules);
            else if (text.trim()) setProblem(sites ? tr("That needs a full address, like youtube.com.") : tr("That app is already on the list."));
          }} />
        {(shown.length > 0 || looking) && (
          <div className="rule-options" onPointerDown={event => event.preventDefault()}>
            {looking && <p role="status">{tr("Looking for your apps…")}</p>}
            <ul ref={options} id={`${id}-options`} role="listbox" aria-label={sites ? tr("Websites") : tr("Installed apps")}>
              {shown.map((option, index) => (
                <li key={option.id} id={`${id}-${index}`} role="option" aria-selected={index === at} title={option.path}
                  onPointerMove={() => { if (index !== at) setActive(index); }} onClick={() => add(option.rules)}>
                  {option.path ? <AppIcon name={option.name} path={option.path} /> : <span className="rule-icon" aria-hidden="true">{option.id === 'typed' ? <Plus size={14} /> : <BrandIcon name={option.name} size={15} />}</span>}
                  <span>{option.name}</span>{option.note && <small>{option.note}</small>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {problem && <p className="rule-problem" role="alert">{problem}</p>}
      {children}
      {items.length > 0 && (
        <ul className="rule-items">
          {items.map(item => {
            const app = sites ? undefined : appForRule(item, apps);
            const name = sites ? item : app?.name ?? appRuleName(item);
            const bad = sites && !isValidDomain(item);
            return (
              <li key={item} data-hot={hot === `${kind}:${item}` || undefined} onPointerEnter={() => onHot(`${kind}:${item}`)} onPointerLeave={() => onHot(null)}>
                {sites ? <span className="rule-icon" aria-hidden="true"><BrandIcon name={item} size={15} /></span> : <AppIcon name={name} path={app?.path} />}
                <span title={item}>{name}{bad && <small>{tr("Not a real address")}</small>}</span>
                <button type="button" aria-label={language === 'ru' ? `Убрать ${name}` : `Remove ${name}`} title={tr("Remove")} onClick={() => { onHot(null); onRemove(item); }}><X size={14} aria-hidden="true" /></button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
