import { expandDomainVariants } from '../../src/desktop/services/domains';

export const BLOCK_START_MARKER = '# --- BEGIN CONTROL MANAGED BLOCKLIST ---';
export const BLOCK_END_MARKER = '# --- END CONTROL MANAGED BLOCKLIST ---';
/** Pre-rename markers — still recognized (and cleaned up) so an old managed
 *  section left in /etc/hosts is never orphaned. New sections always use the
 *  markers above. */
export const LEGACY_BLOCK_START_MARKER = '# --- BEGIN FOCUS MANAGED BLOCKLIST ---';
export const LEGACY_BLOCK_END_MARKER = '# --- END FOCUS MANAGED BLOCKLIST ---';

export const BLOCK_NOTE = '# Managed automatically by Control. Do not edit manually.';

/** Every host name written for these domains, sorted. */
export function managedHostNames(domains: string[]): string[] {
  return [...new Set(domains.flatMap(expandDomainVariants))].sort();
}

/** Managed block section for exactly these domains (normalized/expanded). */
export function buildManagedSection(domains: string[]): string {
  const lines: string[] = [
    BLOCK_START_MARKER,
    BLOCK_NOTE,
  ];
  for (const host of managedHostNames(domains)) {
    lines.push(`127.0.0.1 ${host}`);
    lines.push(`::1 ${host}`);
  }
  lines.push(BLOCK_END_MARKER);
  return lines.join('\n');
}

/** Matches a managed section written by any app version (current or pre-rename). */
export const ANY_MANAGED_SECTION_RE = new RegExp(
  `(?:${BLOCK_START_MARKER}|${LEGACY_BLOCK_START_MARKER})[\\s\\S]*?(?:${BLOCK_END_MARKER}|${LEGACY_BLOCK_END_MARKER})`
);
