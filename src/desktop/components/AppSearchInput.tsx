import { language, tr } from '../language';
import React, { useState, useEffect, useRef } from 'react';
import { AppWindow, FolderOpen, Search } from 'lucide-react';
import { ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { findBlockingService, newBlockRules, searchBlocks, serviceRules } from '../services/appSearch';
import type { BlockRules, BlockSearchResult } from '../services/appSearch';
import { normalizeBlockDomain } from '../services/domains';
import { BrandIcon } from './BrandIcon';

interface AppSearchInputProps {
  theme: ThemeId;
  placeholder?: string;
  disableApps?: boolean;
  disableDomains?: boolean;
  existingRules?: BlockRules;
  onSelectRules?: (rules: BlockSearchResult) => void;
  onSelectApp?: (appName: string, appPath?: string) => void;
  onSelectDomain?: (domain: string) => void;
}

export const AppSearchInput: React.FC<AppSearchInputProps> = ({
  theme,
  placeholder = tr("Search apps & websites to block..."),
  disableApps = false,
  disableDomains = false,
  existingRules,
  onSelectRules,
  onSelectApp,
  onSelectDomain,
}) => {
  const currentTheme = THEMES[theme];

  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<{ query: string; results: BlockSearchResult } | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const results = await searchBlocks(query);
      if (!cancelled) setSearch({ query, results });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, isOpen]);

  const results = search?.query === query ? search.results : null;
  const service = onSelectRules && findBlockingService(query);
  const preview = service && results ? serviceRules(service, results.apps) : null;
  const existing = existingRules || { blocklist: [] };
  const newRules = preview && newBlockRules(existing, preview);
  const newCount = newRules ? newRules.blocklist.length + newRules.blockedApps.length : 0;
  const alreadySaved = (rules: BlockSearchResult) => {
    if (!existingRules) return false;
    const added = newBlockRules(existingRules, rules);
    return added.blocklist.length === 0 && added.blockedApps.length === 0;
  };

  const finishSelection = () => {
    setQuery('');
    setSearch(null);
    setIsOpen(false);
  };

  const handlePick = (rules: BlockSearchResult) => {
    if (alreadySaved(rules)) return;
    if (onSelectRules) {
      onSelectRules(rules);
    } else {
      const app = rules.apps[0];
      const domain = rules.domains[0];
      if (app) onSelectApp?.(app.name, app.path);
      if (domain) onSelectDomain?.(domain);
    }
    finishSelection();
  };

  const hasAny = results &&
    ((!disableApps && results.apps.length > 0) || (!disableDomains && results.domains.length > 0));

  return (
    <div ref={wrapperRef} className="relative flex-1">
      <div className="relative">
        <Search
          className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 pointer-events-none"
          style={{ color: currentTheme.textMuted }}
        />
        <input
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSearch(null);
            setIsOpen(true);
          }}
          aria-label={tr("Search apps and websites")}
          onFocus={() => setIsOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setIsOpen(false);
            if (e.key === 'Enter' && query.trim()) {
              e.preventDefault();
              setIsOpen(true);
              const domain = normalizeBlockDomain(query);
              if (!service && !disableDomains && domain) handlePick({ apps: [], domains: [domain] });
            }
          }}
          placeholder={placeholder}
          className="w-full pl-9 pr-3 py-2.5 ui-radius-control liquid-glass-input text-xs outline-none"
          style={{ color: currentTheme.textPrimary }}
          autoComplete="off"
          spellCheck={false}
        />
      </div>

      {isOpen && service && (
        <section
          aria-label={`${service.name} rule preview`}
          className="mt-2 space-y-3 ui-radius-panel liquid-glass border p-3"
          style={{ color: currentTheme.textPrimary }}
        >
          {!preview ? (
            <p role="status" className="text-xs">{tr("Finding")} {service.name} {tr("rules…")}</p>
          ) : (
            <>
              <h3 className="text-sm font-semibold">{service.name} rules</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="min-w-0">
                  <h4 className="font-semibold mb-1" style={{ color: currentTheme.textSecondary }}>{tr("Websites")}</h4>
                  <ul className="space-y-1">
                    {preview.domains.map(domain => (
                      <li key={domain} className="break-words">
                        {domain}
                        {alreadySaved({ apps: [], domains: [domain] }) && (
                          <span className="ml-2" style={{ color: currentTheme.textMuted }}>{tr("Already added")}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="min-w-0">
                  <h4 className="font-semibold mb-1" style={{ color: currentTheme.textSecondary }}>{tr("Installed apps")}</h4>
                  {preview.apps.length === 0 ? (
                    <p style={{ color: currentTheme.textMuted }}>{tr("No matching app installed")}</p>
                  ) : (
                    <ul className="space-y-1">
                      {preview.apps.map(app => (
                        <li key={app.path} className="break-words" title={app.path}>
                          {app.name}
                          {alreadySaved({ apps: [app], domains: [] }) && (
                            <span className="ml-2" style={{ color: currentTheme.textMuted }}>{tr("Already added")}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
              <button
                type="button"
                disabled={newCount === 0}
                onClick={() => handlePick(preview)}
                className="px-3 py-2 ui-radius-control text-xs font-semibold cursor-pointer disabled:cursor-default disabled:opacity-60 control-filled-button"
                style={{ backgroundColor: currentTheme.accent, color: currentTheme.accentText }}
              >
                {newCount === 0 ? tr("All rules already added") : language === 'ru' ? `Добавить правила (${newCount})` : `Add ${newCount} ${newCount === 1 ? 'rule' : 'rules'}`}
              </button>
            </>
          )}
        </section>
      )}

      {isOpen && !service && query.trim() && results && !hasAny && (
        <p role="status" className="mt-2 text-xs" style={{ color: currentTheme.textSecondary }}>
          {tr("No matching app or website. Enter a full website domain to add it.")}
        </p>
      )}

      {isOpen && !service && results && hasAny && (
        <div
          className="absolute left-0 right-0 top-full mt-2 z-50 overflow-hidden ui-radius-panel liquid-glass-elevated border shadow-2xl motion-blur-in"
          style={{
            backgroundColor: currentTheme.isDark ? 'rgba(12, 14, 22, 0.96)' : 'rgba(255, 255, 255, 0.98)',
            borderColor: currentTheme.isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.1)',
          }}
        >
          <div className="max-h-72 overflow-y-auto py-1.5">
            {!disableApps && results.apps.length > 0 && (
              <div className="px-3 pt-1.5 pb-1">
                <span
                  className="text-[10px] font-mono font-bold uppercase tracking-wider flex items-center space-x-1.5"
                  style={{ color: currentTheme.textMuted }}
                >
                  <span className="inline-flex items-center space-x-1">
                    <AppWindow className="w-3 h-3" />
                    <span>{tr("Applications")}</span>
                  </span>
                </span>
              </div>
            )}
            {!disableApps &&
              results.apps.map((app) => (
                <button
                  key={app.path}
                  type="button"
                  disabled={alreadySaved({ apps: [app], domains: [] })}
                  onClick={() => handlePick({ apps: [app], domains: [] })}
                  className="w-full flex items-center space-x-2.5 px-3 py-2 text-left cursor-pointer disabled:cursor-default disabled:opacity-50"
                  style={{ color: currentTheme.textPrimary }}
                >
                  {/* Real app icon, then brand logo, then generic placeholder */}
                  {app.icon ? (
                    <img
                      src={app.icon}
                      alt=""
                      className="w-[18px] h-[18px] ui-radius-control shrink-0 object-contain"
                      style={{ flexShrink: 0 }}
                    />
                  ) : (
                    <span
                      className="w-[18px] h-[18px] ui-radius-control flex items-center justify-center"
                      style={{
                        flexShrink: 0,
                        backgroundColor: 'rgba(148,163,184,0.15)',
                      }}
                    >
                      <BrandIcon name={app.name} size={14} fallback="globe" />
                    </span>
                  )}
                  <span className="text-xs font-semibold truncate whitespace-nowrap">{app.name}</span>
                  {alreadySaved({ apps: [app], domains: [] }) && <span className="text-[10px]">{tr("Already added")}</span>}
                  <span
                    className="text-[10px] font-mono ml-auto flex items-center space-x-1 shrink-0"
                    style={{ color: currentTheme.textMuted }}
                  >
                    <FolderOpen className="w-2.5 h-2.5" />
                    <span className="max-w-[140px] truncate">{app.path}</span>
                  </span>
                </button>
              ))}

            {!disableDomains && results.domains.length > 0 && (
              <div className="px-3 pt-2 pb-1">
                <span
                  className="text-[10px] font-mono font-bold uppercase tracking-wider flex items-center space-x-1.5"
                  style={{ color: currentTheme.textMuted }}
                >
                  <span className="inline-flex items-center space-x-1">
                    <span className="text-emerald-500">●</span>
                    <span>{tr("Websites")}</span>
                  </span>
                </span>
              </div>
            )}
            {!disableDomains &&
              results.domains.map((domain) => (
                <button
                  key={domain}
                  type="button"
                  disabled={alreadySaved({ apps: [], domains: [domain] })}
                  onClick={() => handlePick({ apps: [], domains: [domain] })}
                  className="w-full flex items-center space-x-2.5 px-3 py-2 text-left cursor-pointer disabled:cursor-default disabled:opacity-50"
                  style={{ color: currentTheme.textPrimary }}
                >
                  <span
                    className="w-[18px] h-[18px] ui-radius-control flex items-center justify-center shrink-0"
                    style={{ flexShrink: 0 }}
                  >
                    <BrandIcon name={domain} size={15} fallback="globe" fallbackColor="#10b981" />
                  </span>
                  <span className="text-xs font-mono truncate whitespace-nowrap">{domain}</span>
                  {alreadySaved({ apps: [], domains: [domain] }) && <span className="text-[10px]">{tr("Already added")}</span>}
                </button>
              ))}
          </div>
        </div>
      )}
    </div>
  );
};
