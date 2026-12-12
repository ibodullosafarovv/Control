import type { InstalledAppInfo } from '../types';
import { DEFAULT_BLOCKLIST } from './defaultData';
import { expandDomainVariants, normalizeBlockDomain } from './domains';

interface BlockingService {
  name: string;
  aliases?: string[];
  domains: string[];
  apps?: string[];
}

const SERVICES: BlockingService[] = [
  {
    name: 'Discord',
    domains: ['discord.com', 'discord.gg', 'discordapp.com', 'cdn.discordapp.com', 'media.discordapp.net'],
    apps: ['Discord PTB', 'Discord Canary'],
  },
  { name: 'YouTube', domains: ['youtube.com', 'youtu.be', 'www.youtube-nocookie.com'] },
  { name: 'X', aliases: ['Twitter'], domains: ['x.com', 'twitter.com'] },
  { name: 'Reddit', domains: ['reddit.com', 'old.reddit.com', 'redd.it'] },
  { name: 'Spotify', domains: ['spotify.com', 'open.spotify.com', 'accounts.spotify.com'] },
  { name: 'Twitch', domains: ['twitch.tv', 'clips.twitch.tv', 'player.twitch.tv'] },
  { name: 'Telegram', domains: ['telegram.org', 'web.telegram.org', 't.me'] },
  { name: 'WhatsApp', domains: ['whatsapp.com', 'web.whatsapp.com', 'wa.me'] },
];

export interface BlockSearchResult {
  apps: InstalledAppInfo[];
  domains: string[];
}

export interface BlockRules {
  blocklist: string[];
  blockedApps?: string[];
}

export function findBlockingService(query: string): BlockingService | undefined {
  const key = query.trim().toLowerCase();
  return SERVICES.find(({ name, aliases }) =>
    name.toLowerCase() === key || aliases?.some(alias => alias.toLowerCase() === key)
  );
}

function appRuleKey(value: string): string {
  return value.trim().split(/[\\/]/).at(-1)!.replace(/\.(app|exe)$/i, '').trim().toLowerCase();
}

export function serviceRules(service: BlockingService, installed: InstalledAppInfo[]): BlockSearchResult {
  const names = new Set([service.name, ...(service.apps || [])].map(appRuleKey));
  return {
    domains: service.domains,
    apps: installed.filter(app => names.has(appRuleKey(app.name)) || names.has(appRuleKey(app.path))),
  };
}

export function newBlockRules(existing: BlockRules, candidates: BlockSearchResult): Required<BlockRules> {
  const coveredHosts = new Set(existing.blocklist.flatMap(expandDomainVariants));
  const appKeys = new Set((existing.blockedApps || []).map(appRuleKey));
  const blocklist: string[] = [];
  const blockedApps: string[] = [];

  for (const domain of candidates.domains) {
    const hostname = normalizeBlockDomain(domain);
    const variants = expandDomainVariants(hostname);
    if (variants.every(variant => coveredHosts.has(variant))) continue;
    blocklist.push(hostname);
    variants.forEach(variant => coveredHosts.add(variant));
  }

  for (const app of candidates.apps) {
    const keys = [appRuleKey(app.name), appRuleKey(app.path)].filter(Boolean);
    const name = app.name.trim().replace(/\.(app|exe)$/i, '');
    if (!name || keys.some(key => appKeys.has(key))) continue;
    blockedApps.push(name);
    keys.forEach(key => appKeys.add(key));
  }
  return { blocklist, blockedApps };
}

export function appendBlockRules(existing: BlockRules, candidates: BlockSearchResult): Required<BlockRules> {
  const added = newBlockRules(existing, candidates);
  const newHosts = new Set(added.blocklist.flatMap(expandDomainVariants));
  const retainedDomains = existing.blocklist.filter(domain => {
    const variants = expandDomainVariants(domain);
    return variants.length === 0 || variants.some(variant => !newHosts.has(variant));
  });
  return {
    blocklist: [...retainedDomains, ...added.blocklist],
    blockedApps: [...(existing.blockedApps || []), ...added.blockedApps],
  };
}

// Query the Electron main process for installed applications.
export async function searchApps(query: string): Promise<InstalledAppInfo[]> {
  if (!window.controlAPI?.searchInstalledApps) return [];
  try {
    return await window.controlAPI.searchInstalledApps(query);
  } catch (err) {
    console.warn('App search failed:', err);
    return [];
  }
}

export function suggestDomains(query: string, limit = 10): string[] {
  const q = query.trim().toLowerCase();
  const direct = normalizeBlockDomain(q);
  return [...new Set([
    ...(direct ? [direct] : []),
    ...(findBlockingService(q)?.domains || []),
    ...DEFAULT_BLOCKLIST.filter(domain => domain.includes(q)),
  ])].slice(0, limit);
}

export async function searchBlocks(query: string): Promise<BlockSearchResult> {
  return { apps: await searchApps(query.trim()), domains: suggestDomains(query) };
}
