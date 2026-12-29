import { readText } from './safeFiles';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { exec, execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { lookup as dnsLookup } from 'dns/promises';
import { COMMON_SUBDOMAINS, expandDomainVariants, normalizeBlockDomain } from '../../src/desktop/services/domains';
export { expandDomainVariants, normalizeBlockDomain } from '../../src/desktop/services/domains';
import {
  BlockingStrategy,
  BlockerStatus,
  AppBlockerStatus,
  InstalledAppInfo,
  BlockerHelperStatus,
} from '../../src/desktop/types';
import { HOSTS_FILE, IS_MAC, IS_WINDOWS } from './platform';
import {
  ANY_MANAGED_SECTION_RE, BLOCK_END_MARKER, BLOCK_NOTE, BLOCK_START_MARKER,
  LEGACY_BLOCK_END_MARKER, LEGACY_BLOCK_START_MARKER, buildManagedSection, managedHostNames,
} from './managedHosts';
export { BLOCK_START_MARKER, BLOCK_END_MARKER, LEGACY_BLOCK_START_MARKER, LEGACY_BLOCK_END_MARKER, buildManagedSection } from './managedHosts';
import { flushWindowsDns, writeWindowsHosts } from './windowsHosts';
import {
  invalidateWindowsProcessSnapshot,
  killWindowsProcess,
  listRunningWindowsProcesses,
  listWindowsInstalledApps,
  windowsBaseName,
  windowsImageName,
} from './windowsApps';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function runCommandWithInput(command: string, args: string[], input: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(stderr.trim() || `${path.basename(command)} exited with code ${code}`));
    });
    // The child can exit before reading stdin (validation failure, helper
    // missing, sudo denial). Without this handler EPIPE becomes an unhandled
    // stream error in the main process; the close handler reports the real
    // failure and read-back verifies success.
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
  });
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

// macOS Finder uses .icns containers that embed PNGs of several sizes. Rather
// than app.getFileIcon (which can wedge on some Electron/macOS combos), we
// parse the container and return the largest embedded PNG as a data URL.
function pngFromBundle(bundlePath: string): string | null {
  try {
    const resourcesDir = path.join(bundlePath, 'Contents', 'Resources');
    let iconFiles: string[];
    try {
      iconFiles = fs.readdirSync(resourcesDir).filter((f) => /\.icns$/i.test(f));
    } catch {
      iconFiles = [];
    }
    // { buf, start, end } of the largest valid embedded PNG found across all
    // .icns files in the bundle.
    let best: { buf: Buffer; start: number; end: number; w: number; h: number } | null = null;

    for (const file of iconFiles) {
      let buf: Buffer;
      try {
        buf = fs.readFileSync(path.join(resourcesDir, file));
      } catch {
        continue;
      }

      // Walk the .icns container chunk-by-chunk. Each embedded PNG begins with
      // its signature inside one of these chunks; some icns formats store the
      // PNG raw, but we simply scan for PNG signatures and validate by walking
      // the PNG's own chunks forwards from the IHDR.
      let idx = -1;
      while ((idx = buf.indexOf(PNG_SIGNATURE, idx + 1)) !== -1) {
        let pos = idx + 8; // start of the PNG's first chunk (length field)
        if (buf.toString('ascii', pos + 4, pos + 8) !== 'IHDR') continue;
        const firstLen = buf.readUInt32BE(pos);
        const w = buf.readUInt32BE(pos + 8);
        const h = buf.readUInt32BE(pos + 12);
        if (!w || !h || w > 4096 || h > 4096) continue;
        let cursor = pos + 8 + firstLen + 4; // skip IHDR data + CRC
        let end = 0;
        while (cursor + 8 <= buf.length) {
          const len = buf.readUInt32BE(cursor);
          const type = buf.toString('ascii', cursor + 4, cursor + 8);
          if (type === 'IEND') {
            end = cursor + 8 + len;
            break;
          }
          cursor += 8 + len + 4; // data + CRC
        }
        if (end <= idx) continue;
        if (!best || w * h > best.w * best.h) {
          best = { buf, start: idx, end, w, h };
        }
      }
    }

    if (!best || best.end - best.start <= 8) return null;
    const png = best.buf.subarray(best.start, best.end);
    return `data:image/png;base64,${png.toString('base64')}`;
  } catch {
    return null;
  }
}

const SELFCONTROL_CLI_PATH = '/Applications/SelfControl.app/Contents/MacOS/selfcontrol-cli';

/** Bundle executables that are shared by many unrelated apps and are never
 *  safe to match/kill by process name alone. */
const GENERIC_EXECUTABLES = new Set([
  'electron',
  'java',
  'python',
  'python3',
  'node',
  'ruby',
  'perl',
  'mono',
  'dotnet',
  'helper',
  'launcher',
  'app',
]);

// ── Pure, unit-tested helpers ──────────────────────────────────────────────
// macOS hosts changes use the one-time helper in non-interactive mode.
// Administrator prompts are reserved for explicit helper setup or removal.

/** Only the system can write to this folder, so nobody can swap the helper. */
export const HOSTS_HELPER_PATH = '/Library/PrivilegedHelperTools/control-hosts-helper';
/** The first helper replaced the hosts file with whatever text it was given. */
export const LEGACY_HOSTS_HELPER_PATH = '/usr/local/libexec/control-hosts-helper';
export const HOSTS_SUDOERS_PATH = '/etc/sudoers.d/control-hosts';

/**
 * Root-owned helper. Any program the person runs can call it without a
 * password, so it never takes hosts-file text. `apply` reads bare host names,
 * one per line, and `clear` reads nothing. It rebuilds only Control's own
 * section, where every name points back to this computer.
 */
export const HOSTS_HELPER_SCRIPT = `#!/bin/sh
set -eu
PATH=/usr/bin:/bin:/usr/sbin:/sbin
LC_ALL=C
export PATH LC_ALL
umask 077
MODE="\${1:-}"
case "$MODE" in
  apply|clear) ;;
  *) echo "control-hosts-helper: invalid mode" >&2; exit 64 ;;
esac
HOSTS=/private/etc/hosts
LIST="$(mktemp /private/etc/.hosts.control.XXXXXX)"
NEXT="$(mktemp /private/etc/.hosts.control.XXXXXX)"
trap 'rm -f "$LIST" "$NEXT"' EXIT
trap 'exit 1' INT TERM
if [ "$MODE" = "apply" ]; then
  head -c 524288 > "$LIST"
  if [ "$(tr -d 'a-z0-9.\\n-' < "$LIST" | wc -c)" -ne 0 ] || ! awk '
    length($0) > 253 || $0 !~ /^[a-z0-9-]+([.][a-z0-9-]+)+$/ { bad = 1 }
    END { exit (bad || NR < 1 || NR > 2000) ? 1 : 0 }
  ' "$LIST"; then
    echo "control-hosts-helper: refusing anything but a list of host names" >&2
    exit 65
  fi
  sort -u -o "$LIST" "$LIST"
fi
awk '
  function emit(line) {
    if (line ~ /^[ \\t\\r]*$/) { blank = blank line "\\n"; return }
    printf "%s%s\\n", blank, line; blank = ""
  }
  { line = $0; sub(/\\r$/, "", line) }
  !inside && (line == "${BLOCK_START_MARKER}" || line == "${LEGACY_BLOCK_START_MARKER}") { inside = 1; held = 0; next }
  inside && (line == "${BLOCK_END_MARKER}" || line == "${LEGACY_BLOCK_END_MARKER}") { inside = 0; next }
  inside { kept[held++] = $0; next }
  { emit($0) }
  END { if (inside) for (i = 0; i < held; i++) emit(kept[i]) }
' "$HOSTS" > "$NEXT"
if [ "$MODE" = "apply" ]; then
  printf '\\n%s\\n%s\\n' '${BLOCK_START_MARKER}' '${BLOCK_NOTE}' >> "$NEXT"
  awk '{ print "127.0.0.1 " $0; print "::1 " $0 }' "$LIST" >> "$NEXT"
  printf '%s\\n' '${BLOCK_END_MARKER}' >> "$NEXT"
fi
chown root:wheel "$NEXT"
chmod 644 "$NEXT"
mv -f "$NEXT" "$HOSTS"
dscacheutil -flushcache >/dev/null 2>&1 || true
killall -HUP mDNSResponder >/dev/null 2>&1 || true
`;

/** Shell-escape one argument for /bin/sh double-quote context. */
export function shellQuote(s: string): string {
  return `"${s.replace(/(["$`\\])/g, '\\$1')}"`;
}

/** One AppleScript dialog that installs the helper + narrow sudoers rule. */
export function helperInstallCommand(username: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(username)) {
    throw new Error('Unsupported macOS username for the privilege helper.');
  }
  const helperB64 = Buffer.from(HOSTS_HELPER_SCRIPT, 'utf-8').toString('base64');
  const sudoers = `${username} ALL=(root) NOPASSWD: ${HOSTS_HELPER_PATH} apply, ${HOSTS_HELPER_PATH} clear\n`;
  const sudoersB64 = Buffer.from(sudoers, 'utf-8').toString('base64');
  const shell = [
    'set -e',
    `mkdir -p ${path.posix.dirname(HOSTS_HELPER_PATH)}`,
    `printf %s ${helperB64} | /usr/bin/base64 -D > ${HOSTS_HELPER_PATH}.tmp`,
    `chown root:wheel ${HOSTS_HELPER_PATH}.tmp`,
    `chmod 755 ${HOSTS_HELPER_PATH}.tmp`,
    `mv -f ${HOSTS_HELPER_PATH}.tmp ${HOSTS_HELPER_PATH}`,
    `printf %s ${sudoersB64} | /usr/bin/base64 -D > ${HOSTS_SUDOERS_PATH}.tmp`,
    `chown root:wheel ${HOSTS_SUDOERS_PATH}.tmp`,
    `chmod 440 ${HOSTS_SUDOERS_PATH}.tmp`,
    `/usr/sbin/visudo -cf ${HOSTS_SUDOERS_PATH}.tmp`,
    `mv -f ${HOSTS_SUDOERS_PATH}.tmp ${HOSTS_SUDOERS_PATH}`,
    // The new rule no longer allows the first helper. Take it away as well.
    `rm -f ${LEGACY_HOSTS_HELPER_PATH}`,
  ].join(' && ');
  return `osascript -e 'do shell script ${shellQuote(shell)} with administrator privileges'`;
}

/** One AppleScript dialog that removes the helper + sudoers rule. */
export function helperRemoveCommand(): string {
  const shell = [
    `rm -f ${HOSTS_HELPER_PATH} ${LEGACY_HOSTS_HELPER_PATH}`,
    `rm -f ${HOSTS_SUDOERS_PATH}`,
    `rm -f ${HOSTS_HELPER_PATH}.tmp`,
    `rm -f ${HOSTS_SUDOERS_PATH}.tmp`,
  ].join(' && ');
  return `osascript -e 'do shell script ${shellQuote(shell)} with administrator privileges'`;
}

/** Run one privileged shell command (see policy note above). */
export async function runPrivilegedShell(
  command: string,
  execFn: (cmd: string) => Promise<unknown> = execAsync
): Promise<void> {
  await execFn(command);
}

/** Normalize, dedupe and cap a user-provided blocklist. */
export function normalizeDomainList(domains: string[]): string[] {
  if (!Array.isArray(domains)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of domains) {
    const clean = normalizeBlockDomain(raw);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 500) break;
  }
  return out;
}

/** True when a managed section is present at all (stop is a no-op otherwise). */
export function hasManagedSection(hostsContent: string): boolean {
  return ANY_MANAGED_SECTION_RE.test(hostsContent);
}

/** Hostnames present in the managed section (expanded variants included). */
export function parseManagedDomains(hostsContent: string): string[] {
  const match = hostsContent.match(ANY_MANAGED_SECTION_RE);
  if (!match) return [];
  const found = new Set<string>();
  for (const line of match[0].split('\n')) {
    const parsed = line.trim().match(/^(?:127\.0\.0\.1|::1)\s+(\S+)$/);
    if (parsed?.[1]) found.add(parsed[1].toLowerCase());
  }
  return Array.from(found).sort();
}

/** Collapse common-subdomain variants back to the domains a user configured. */
function collapseBaseDomains(domains: Iterable<string>): string[] {
  const all = new Set(domains);
  return Array.from(all)
    .filter((domain) => {
      for (const prefix of COMMON_SUBDOMAINS) {
        if (!domain.startsWith(`${prefix}.`)) continue;
        const apex = domain.slice(prefix.length + 1);
        if (all.has(apex)) return false;
      }
      return true;
    })
    .sort();
}

/** Canonical base domains for a configured list (same shape as status). */
export function baseDomainList(domains: string[]): string[] {
  const variants = new Set<string>();
  for (const domain of normalizeDomainList(domains)) {
    for (const variant of expandDomainVariants(domain)) variants.add(variant);
  }
  return collapseBaseDomains(variants);
}

/** Collapse www/m/mobile variants back to the domains the user configured. */
export function managedBaseDomains(hostsContent: string): string[] {
  return collapseBaseDomains(parseManagedDomains(hostsContent));
}

/** True when the file already blocks exactly these domains (skip, no prompt). */
export function hostsAlreadyBlocked(currentHosts: string, domains: string[]): boolean {
  const match = currentHosts.match(ANY_MANAGED_SECTION_RE);
  if (!match) return false;
  return match[0].replace(/\r\n/g, '\n') === buildManagedSection(domains);
}

/** Full hosts content with the managed section (re)built for these domains. */
export function buildHostsContent(currentHosts: string, domains: string[]): string {
  const cleanHosts = currentHosts
    .replace(new RegExp(ANY_MANAGED_SECTION_RE.source, 'g'), '')
    .trim();
  return `${cleanHosts}\n\n${buildManagedSection(domains)}\n`;
}

/** Hosts content with the managed section removed. */
export function stripManagedSection(currentHosts: string): string {
  return (
    currentHosts
      .replace(new RegExp(ANY_MANAGED_SECTION_RE.source, 'g'), '')
      .trim() + '\n'
  );
}

function readHostsFile(): string {
  try {
    return readText(HOSTS_FILE, 8 * 1024 * 1024);
  } catch {
    return '';
  }
}

function hostsFileWritable(): boolean {
  try {
    fs.accessSync(HOSTS_FILE, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

type InstalledHelper = 'none' | 'outdated' | 'current';

/** A helper that is not exactly this version's must be approved again. */
function helperOnDisk(): InstalledHelper {
  if (!IS_MAC) return 'none';
  try {
    const stat = fs.statSync(HOSTS_HELPER_PATH);
    if (stat.isFile() && stat.uid === 0 && (stat.mode & 0o111) !== 0 && fs.existsSync(HOSTS_SUDOERS_PATH)) {
      return fs.readFileSync(HOSTS_HELPER_PATH, 'utf-8') === HOSTS_HELPER_SCRIPT ? 'current' : 'outdated';
    }
  } catch {
    /* Not installed, or not readable. */
  }
  return fs.existsSync(LEGACY_HOSTS_HELPER_PATH) ? 'outdated' : 'none';
}

async function flushDns(): Promise<void> {
  if (IS_WINDOWS) {
    await flushWindowsDns();
    return;
  }
  try {
    await execFileAsync('/usr/bin/dscacheutil', ['-flushcache'], { timeout: 5000 });
  } catch {
    /* DNS cache flush is best-effort. */
  }
  try {
    await execFileAsync('/usr/bin/killall', ['-HUP', 'mDNSResponder'], { timeout: 5000 });
  } catch {
    /* mDNSResponder may not be running in every environment. */
  }
}

function isLoopback(address: string): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '0.0.0.0';
}

async function probeWithGetaddrinfo(domain: string): Promise<boolean> {
  try {
    const addresses = await withTimeout(
      dnsLookup(domain, { all: true, verbatim: true }),
      2500
    );
    return addresses.some((entry) => isLoopback(entry.address));
  } catch {
    return false;
  }
}

async function probeWithDirectoryService(domain: string): Promise<boolean> {
  if (!IS_MAC) return false;
  try {
    const { stdout } = await withTimeout(
      execFileAsync('/usr/bin/dscacheutil', ['-q', 'host', '-a', 'name', domain], {
        timeout: 2500,
      }) as unknown as Promise<{ stdout: string }>,
      3000
    );
    return /ip_address:\s*(?:127\.0\.0\.1|::1|0\.0\.0\.0)/i.test(stdout || '');
  } catch {
    return false;
  }
}

async function verifyDomainResolution(domains: string[]): Promise<boolean> {
  const probes = domains.slice(0, 3);
  if (probes.length === 0) return true;
  const results = await Promise.all(
    probes.map(async (domain) => {
      if (await probeWithGetaddrinfo(domain)) return true;
      return probeWithDirectoryService(domain);
    })
  );
  return results.some(Boolean);
}

interface DesiredBlock {
  domains: string[];
  strategy: BlockingStrategy;
  durationMinutes?: number;
}

interface ApplyResult {
  success: boolean;
  error?: string;
}

export class DistractionBlocker {
  private activeDomains: string[] = [];
  private currentStrategy: BlockingStrategy = 'none';
  private selfControlActive = false;
  private lastError?: string;
  private lastVerified = false;
  private lastVerifiedAt?: number;
  private helper: InstalledHelper = helperOnDisk();
  private helperReady = false;
  private helperCheckedAt = 0;

  // Latest-wins queue. A burst of requests produces one privileged write for
  // the final desired state; every waiting caller observes its result.
  private pending: DesiredBlock | null | undefined = undefined;
  private processing = false;
  private waiters: Array<(result: ApplyResult) => void> = [];
  private lastAppliedKey = '';

  isSelfControlInstalled(): boolean {
    return IS_MAC && fs.existsSync(SELFCONTROL_CLI_PATH);
  }

  async isSelfControlRunning(): Promise<boolean> {
    if (!IS_MAC || !this.isSelfControlInstalled()) return false;
    try {
      const { stdout } = await execFileAsync(SELFCONTROL_CLI_PATH, ['is-running'], {
        timeout: 10000,
      });
      return stdout.trim().includes('YES');
    } catch {
      return false;
    }
  }

  async refreshHelperStatus(force = false): Promise<boolean> {
    if (!IS_MAC) {
      this.helper = 'none';
      this.helperReady = false;
      this.helperCheckedAt = Date.now();
      return false;
    }
    if (!force && Date.now() - this.helperCheckedAt < 15000) return this.helperReady;
    this.helper = helperOnDisk();
    if (this.helper !== 'current') {
      this.helperReady = false;
      this.helperCheckedAt = Date.now();
      return false;
    }
    try {
      // The sudoers rule matches the helper together with its mode argument.
      const listArgs = ['-k', '-n', '-l', HOSTS_HELPER_PATH];
      await Promise.all([
        execFileAsync('/usr/bin/sudo', [...listArgs, 'apply'], { timeout: 5000 }),
        execFileAsync('/usr/bin/sudo', [...listArgs, 'clear'], { timeout: 5000 }),
      ]);
      this.helperReady = true;
    } catch {
      this.helperReady = false;
    }
    this.helperCheckedAt = Date.now();
    return this.helperReady;
  }

  async getHelperStatus(): Promise<BlockerHelperStatus> {
    await this.refreshHelperStatus(true);
    return {
      installed: this.helper !== 'none',
      outdated: this.helper === 'outdated',
      ready: this.helperReady,
      path: IS_MAC ? HOSTS_HELPER_PATH : '',
    };
  }

  async installHelper(): Promise<{ success: boolean; error?: string }> {
    if (!IS_MAC) {
      return { success: false, error: 'The privilege helper is only used on macOS.' };
    }
    try {
      if (await this.refreshHelperStatus(true)) return { success: true };
      const username = os.userInfo().username;
      await runPrivilegedShell(helperInstallCommand(username));
      const ready = await this.refreshHelperStatus(true);
      if (!ready) {
        return {
          success: false,
          error: 'The helper was installed, but sudoers did not grant passwordless access.',
        };
      }
      return { success: true };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async removeHelper(): Promise<{ success: boolean; error?: string }> {
    if (!IS_MAC) {
      return { success: false, error: 'The privilege helper is only used on macOS.' };
    }
    try {
      if (hasManagedSection(readHostsFile())) {
        return { success: false, error: 'Stop website blocking before removing its helper.' };
      }
      await runPrivilegedShell(helperRemoveCommand());
      await this.refreshHelperStatus(true);
      return { success: true };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async startBlocking(
    domains: string[],
    strategy: BlockingStrategy = 'dynamic_hosts',
    options?: { durationMinutes?: number }
  ): Promise<ApplyResult> {
    if (!Array.isArray(domains)) return { success: false, error: 'Invalid blocklist.' };
    const clean = normalizeDomainList(domains);
    if (clean.length === 0 || strategy === 'none') {
      return this.stopBlocking();
    }
    const effectiveStrategy: BlockingStrategy =
      strategy === 'selfcontrol' && this.isSelfControlInstalled() ? 'selfcontrol' : 'dynamic_hosts';
    return this.enqueue({
      domains: clean,
      strategy: effectiveStrategy,
      durationMinutes: options?.durationMinutes,
    });
  }

  async stopBlocking(): Promise<ApplyResult> {
    return this.enqueue(null);
  }

  private enqueue(desired: DesiredBlock | null): Promise<ApplyResult> {
    this.pending = desired;
    return new Promise<ApplyResult>((resolve) => {
      this.waiters.push(resolve);
      if (!this.processing) void this.drain();
    });
  }

  private desiredKey(desired: DesiredBlock | null): string {
    return desired
      ? JSON.stringify({
          strategy: desired.strategy,
          domains: desired.domains,
          durationMinutes: desired.durationMinutes ?? null,
        })
      : 'none';
  }

  private desiredSatisfied(desired: DesiredBlock | null): boolean {
    if (!desired) return !this.getStatus().isActive;
    if (desired.strategy === 'selfcontrol') return this.selfControlActive;
    return hostsAlreadyBlocked(readHostsFile(), desired.domains);
  }

  private async drain(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.pending !== undefined) {
        const target = this.pending;
        this.pending = undefined;
        const key = this.desiredKey(target);
        let result: ApplyResult;

        if (key === this.lastAppliedKey && this.desiredSatisfied(target)) {
          result = { success: true };
        } else {
          try {
            result = target === null ? await this.applyStop() : await this.applyDesired(target);
          } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err);
            this.lastError = message;
            result = { success: false, error: message };
          }
          if (result.success) this.lastAppliedKey = key;
        }

        if (this.pending === undefined) {
          const waiters = this.waiters.splice(0);
          for (const resolve of waiters) resolve(result);
        }
      }
    } finally {
      this.processing = false;
      if (this.pending !== undefined) void this.drain();
    }
  }

  private async applyDesired(desired: DesiredBlock): Promise<ApplyResult> {
    if (desired.strategy === 'selfcontrol') {
      if (await this.isSelfControlRunning()) {
        return {
          success: false,
          error: 'SelfControl is already running and cannot be stopped or reconfigured early.',
        };
      }
      const cleared = await this.applyHostsStop();
      if (!cleared.success) return cleared;
      return this.startSelfControlInternal(desired.domains, desired.durationMinutes ?? 25);
    }
    if (this.selfControlActive) {
      const stillRunning = await this.isSelfControlRunning();
      this.selfControlActive = stillRunning;
      if (stillRunning) {
        return {
          success: false,
          error: 'A SelfControl block is running; wait for it to end before using hosts blocking.',
        };
      }
    }
    return this.applyHostsBlock(desired.domains);
  }

  private async applyHostsBlock(domains: string[]): Promise<ApplyResult> {
    const currentHosts = readText(HOSTS_FILE, 8 * 1024 * 1024);

    if (hostsAlreadyBlocked(currentHosts, domains)) {
      this.activeDomains = domains;
      this.currentStrategy = 'dynamic_hosts';
      this.selfControlActive = false;
      return { success: true };
    }

    await this.writeHosts(currentHosts, domains);

    const after = readHostsFile();
    if (!hostsAlreadyBlocked(after, domains)) {
      throw new Error(`${HOSTS_FILE} was written but the Control managed block did not survive read-back.`);
    }

    const verified = await verifyDomainResolution(domains);
    this.activeDomains = domains;
    this.currentStrategy = 'dynamic_hosts';
    this.selfControlActive = false;
    this.lastVerified = verified;
    this.lastVerifiedAt = verified ? Date.now() : undefined;
    this.lastError = verified
      ? undefined
      : 'Hosts are installed, but a DNS probe did not resolve to loopback yet. Flush the browser cache or restart the browser.';
    return { success: true };
  }

  private async applyHostsStop(): Promise<ApplyResult> {
    const currentHosts = readText(HOSTS_FILE, 8 * 1024 * 1024);
    if (!hasManagedSection(currentHosts)) {
      this.activeDomains = this.selfControlActive ? this.activeDomains : [];
      this.lastVerified = true;
      return { success: true };
    }

    await this.writeHosts(currentHosts, []);

    if (hasManagedSection(readHostsFile())) {
      throw new Error(`${HOSTS_FILE} was written but the Control managed block is still present.`);
    }

    this.activeDomains = [];
    this.selfControlActive = false;
    this.currentStrategy = 'none';
    this.lastVerified = true;
    this.lastVerifiedAt = Date.now();
    this.lastError = undefined;
    return { success: true };
  }

  private async applyStop(): Promise<ApplyResult> {
    const hostsResult = await this.applyHostsStop();
    if (!hostsResult.success) return hostsResult;

    if (this.selfControlActive || this.currentStrategy === 'selfcontrol') {
      const running = await this.isSelfControlRunning();
      this.selfControlActive = running;
      if (running) {
        this.currentStrategy = 'selfcontrol';
        return {
          success: false,
          error: 'SelfControl blocks cannot be stopped early; the block will end at its scheduled time.',
        };
      }
    }
    this.selfControlActive = false;
    this.currentStrategy = 'none';
    this.lastError = undefined;
    return { success: true };
  }

  private async writeHosts(currentHosts: string, domains: string[]): Promise<void> {
    if (IS_WINDOWS) {
      // The elevated helper reads the current file after the UAC prompt.
      return writeWindowsHosts(domains);
    }
    const content = domains.length ? buildHostsContent(currentHosts, domains) : stripManagedSection(currentHosts);

    // Fast path for machines where the user already has write access.
    if (hostsFileWritable()) {
      try {
        fs.writeFileSync(HOSTS_FILE, content, 'utf-8');
        await flushDns();
        return;
      } catch {
        // Fall through to the privileged path.
      }
    }

    await this.refreshHelperStatus();
    if (this.helperReady) {
      const names = managedHostNames(domains);
      await runCommandWithInput('/usr/bin/sudo', ['-n', HOSTS_HELPER_PATH, names.length ? 'apply' : 'clear'],
        names.map(name => `${name}\n`).join(''));
      return;
    }
    if (this.helper === 'outdated' && !domains.length && fs.existsSync(LEGACY_HOSTS_HELPER_PATH)) {
      // Sites blocked before the update must not stay blocked until the new
      // helper is approved. The first helper takes the whole file.
      await runCommandWithInput('/usr/bin/sudo', ['-n', LEGACY_HOSTS_HELPER_PATH, 'clear'], content);
      return;
    }

    throw new Error(IS_MAC
      ? this.helper === 'outdated'
        ? 'Website blocking has a safety update. Approve it once in Settings → General → Website blocking.'
        : 'Website blocking needs one-time setup. Open Settings → General → Website blocking.'
      : 'Control does not have permission to update the hosts file.');
  }

  async startSelfControl(domains: string[], minutes: number): Promise<ApplyResult> {
    if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 24 * 60) {
      return { success: false, error: 'Invalid duration (1–1440 minutes).' };
    }
    return this.startBlocking(domains, 'selfcontrol', { durationMinutes: minutes });
  }

  private async startSelfControlInternal(domains: string[], minutes: number): Promise<ApplyResult> {
    if (!this.isSelfControlInstalled()) {
      return { success: false, error: 'SelfControl is not available on this platform.' };
    }
    if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 24 * 60) {
      minutes = 25;
    }

    const expanded = new Set<string>();
    for (const domain of domains) {
      for (const variant of expandDomainVariants(domain)) expanded.add(variant);
    }
    const blocklistPath = path.join(
      os.tmpdir(),
      `control-selfcontrol-${randomUUID()}.txt`
    );
    fs.writeFileSync(blocklistPath, Array.from(expanded).sort().join('\n'), { flag: 'wx', mode: 0o600 });

    const endDate = new Date(Date.now() + Math.round(minutes) * 60 * 1000).toISOString();
    await execFileAsync(
      SELFCONTROL_CLI_PATH,
      ['start', '--blocklist', blocklistPath, '--enddate', endDate],
      { timeout: 30000 }
    );

    let running = false;
    for (let attempt = 0; attempt < 6 && !running; attempt++) {
      running = await this.isSelfControlRunning();
      if (!running) await new Promise((resolve) => setTimeout(resolve, 350));
    }
    if (!running) {
      return {
        success: false,
        error: 'SelfControl was asked to start but reports that no block is running.',
      };
    }

    this.activeDomains = domains;
    this.currentStrategy = 'selfcontrol';
    this.selfControlActive = true;
    this.lastVerified = true;
    this.lastVerifiedAt = Date.now();
    this.lastError = undefined;
    return { success: true };
  }

  /** Adopt whatever is actually installed on disk. Called at app startup. */
  async reconcileOnStartup(): Promise<BlockerStatus> {
    await this.refreshHelperStatus(true);
    const content = readHostsFile();
    if (hasManagedSection(content)) {
      this.activeDomains = managedBaseDomains(content);
      this.currentStrategy = 'dynamic_hosts';
      this.lastVerified = false;
      this.lastVerifiedAt = undefined;
    } else {
      this.activeDomains = [];
      if (this.currentStrategy !== 'selfcontrol') this.currentStrategy = 'none';
    }

    this.selfControlActive = await this.isSelfControlRunning();
    if (this.selfControlActive) {
      this.currentStrategy = 'selfcontrol';
      this.lastVerified = true;
      this.lastVerifiedAt = Date.now();
    }
    return this.getStatus();
  }

  async refreshStatus(): Promise<BlockerStatus> {
    await this.refreshHelperStatus();
    if (this.currentStrategy === 'selfcontrol' || this.selfControlActive) {
      this.selfControlActive = await this.isSelfControlRunning();
    }

    const status = this.getStatus();
    if (
      status.isActive &&
      status.strategy === 'dynamic_hosts' &&
      status.blockedDomains.length > 0 &&
      (!this.lastVerifiedAt || Date.now() - this.lastVerifiedAt > 30000)
    ) {
      const verified = await verifyDomainResolution(status.blockedDomains);
      this.lastVerified = verified;
      this.lastVerifiedAt = verified ? Date.now() : undefined;
      if (verified) {
        // A later successful probe clears an earlier "not resolved yet"
        // warning; otherwise the UI would keep showing a stale error.
        this.lastError = undefined;
      } else {
        this.lastError =
          'Hosts are installed, but DNS has not resolved to loopback yet. Restart the browser if it is still reachable.';
      }
    }
    return this.getStatus();
  }

  getStatus(): BlockerStatus {
    const content = readHostsFile();
    const hostsActive = hasManagedSection(content);
    const selfControlActive = this.selfControlActive && this.currentStrategy === 'selfcontrol';
    const domains = hostsActive
      ? managedBaseDomains(content)
      : selfControlActive
        ? this.activeDomains
        : [];

    if (hostsActive && this.currentStrategy !== 'selfcontrol') {
      this.currentStrategy = 'dynamic_hosts';
    }

    return {
      isActive: hostsActive || selfControlActive,
      strategy: this.currentStrategy,
      blockedCount: domains.length,
      blockedDomains: domains,
      lastError: this.lastError,
      selfControlAvailable: this.isSelfControlInstalled(),
      hostsManageable: IS_WINDOWS ? true : this.helperReady || hostsFileWritable(),
      verified: hostsActive ? this.lastVerified : selfControlActive,
      lastVerifiedAt: this.lastVerifiedAt,
      helperInstalled: this.helper !== 'none',
      helperReady: this.helperReady,
    };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// AppBlocker: Native macOS Application Blocking Engine
// Kills running blocked apps and polls to re-kill them during control sessions
// ─────────────────────────────────────────────────────────────────────────────

const APP_SEARCH_DIRS = (): string[] => [
  '/Applications',
  '/Applications/Utilities',
  '/System/Applications',
  '/System/Applications/Utilities',
  path.join(os.homedir(), 'Applications'),
  path.join(os.homedir(), 'Applications', 'Chrome Apps.localized'),
];

function plistString(text: string, key: string): string | undefined {
  const match = text.match(
    new RegExp(`<key>${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</key>\\s*<string>([^<]+)</string>`)
  );
  return match?.[1]?.trim() || undefined;
}

function appInfoFromBundle(
  bundlePath: string,
  fallback: string
): { name: string; bundleId?: string; executable?: string } {
  try {
    const plistPath = path.join(bundlePath, 'Contents', 'Info.plist');
    const text = readText(plistPath);
    return {
      name: plistString(text, 'CFBundleDisplayName') || plistString(text, 'CFBundleName') || fallback,
      bundleId: plistString(text, 'CFBundleIdentifier'),
      executable: plistString(text, 'CFBundleExecutable'),
    };
  } catch {
    return { name: fallback };
  }
}

/**
 * Only top-level, user-launchable application bundles may become allowlist
 * kill targets. Spotlight also indexes CoreServices, XPC services and helper
 * bundles; inverting that full index would repeatedly kill Finder, Dock,
 * Control Center and other parts of macOS.
 */
export function isMacAllowlistEligible(appPath: string): boolean {
  if (!appPath || !path.isAbsolute(appPath) || !appPath.toLowerCase().endsWith('.app')) return false;

  const normalized = path.normalize(appPath);
  if (normalized.startsWith('/System/Library/') || normalized.startsWith('/Library/')) return false;

  const roots = [
    '/Applications',
    '/System/Applications',
    path.join(os.homedir(), 'Applications'),
  ];
  const root = roots.find((candidate) => normalized.startsWith(`${candidate}${path.sep}`));
  if (!root) return false;

  // Reject nested helper bundles such as Foo.app/Contents/Frameworks/Helper.app.
  const relative = path.relative(root, normalized);
  const segments = relative.split(path.sep);
  return segments.length > 0 && !segments.slice(0, -1).some((segment) => segment.toLowerCase().endsWith('.app'));
}

/** Browsers whose tabs Control cannot check, so a website allowlist closes them. */
const UNCHECKED_BROWSERS = new Set([
  'com.google.chrome', 'com.google.chrome.beta', 'com.google.chrome.dev', 'com.google.chrome.canary',
  'org.chromium.chromium', 'org.mozilla.firefox', 'org.mozilla.firefoxdeveloperedition', 'org.mozilla.nightly',
  'com.microsoft.edgemac', 'com.brave.browser', 'company.thebrowser.browser', 'company.thebrowser.dia',
  'com.operasoftware.opera', 'com.operasoftware.operagx', 'com.vivaldi.vivaldi', 'com.duckduckgo.macos.browser',
  'com.kagi.kagimacos', 'app.zen-browser.zen', 'org.torproject.torbrowser', 'ru.yandex.desktop.yandex-browser',
  'com.openai.atlas', 'ai.perplexity.comet', 'com.apple.safaritechnologypreview',
]);

/** A new tab or start page shows no website. */
function isBlankPage(url: string): boolean {
  return url === 'missing value' || /^(?:about:blank|favorites:|topsites:|history:|bookmarks:)/i.test(url);
}

function safeProcessName(name: string): boolean {
  return (
    !!name &&
    !name.startsWith('-') && name.length <= 120 &&
    !/[\x00-\x1f]/.test(name) &&
    /^[A-Za-z0-9 _+.\-]+$/.test(name)
  );
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface AppTarget {
  displayName: string;
  bundlePath?: string;
  exactNames: string[];
  /** Closed because of the website allowlist, not because the person chose the app. */
  forWebsites?: boolean;
}

export class AppBlocker {
  private activeTargets: AppTarget[] = [];
  private isActive = false;
  private restrictionMode: 'blocklist' | 'allowlist' = 'blocklist';
  private allowedApps: string[] = [];
  private allowedSafariDomains: string[] = [];
  private chromeSharedWithAllowedWebApp = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private pollBusy = false;
  private cachedApps: InstalledAppInfo[] | null = null;
  private cachedAppsAt = 0;
  private safariProblem: string | null = null;
  private cachedAppsIcons = new Map<string, string>();
  private iconProvider: ((appPath: string) => Promise<string>) | null = null;
  private readonly POLL_INTERVAL_MS = IS_WINDOWS ? 4_000 : 2_000;
  private readonly APP_LIST_MAX_AGE_MS = 60_000;
  private readonly TERM_GRACE_MS = 1_600;
  private readonly WINDOWS_TERM_GRACE_MS = 700;

  /** The main process supplies a native icon reader (app.getFileIcon) on Windows. */
  setIconProvider(provider: ((appPath: string) => Promise<string>) | null): void {
    this.iconProvider = provider;
  }

  /** `allowedDomains` limits browsing to those websites (macOS only, checked in Safari). */
  async startBlocking(appNames: string[], allowedDomains: string[] = []): Promise<{ success: boolean; error?: string }> {
    if (!Array.isArray(appNames)) return { success: false, error: 'Invalid app list.' };
    const requested = appNames
      .filter((app): app is string => typeof app === 'string')
      .map((app) => app.replace(/\.(app|exe)$/i, '').trim())
      .filter(Boolean)
      .slice(0, 200);

    const websites = IS_MAC ? normalizeDomainList(allowedDomains) : [];
    if (requested.length === 0 && websites.length === 0) return this.stopBlocking();

    let installed = await this.listInstalledApps();
    let lookup = this.appLookup(installed);
    // The app may have been installed or first opened since the last search.
    if (IS_WINDOWS && Date.now() - this.cachedAppsAt > this.APP_LIST_MAX_AGE_MS &&
        requested.some((name) => !lookup.has(name.toLowerCase()))) {
      this.cachedApps = null;
      installed = await this.listInstalledApps();
      lookup = this.appLookup(installed);
    }

    const targets: AppTarget[] = [];
    const seen = new Set<string>();
    for (const name of requested) {
      const info = lookup.get(name.toLowerCase());
      if (!info) continue; // An uninstalled app may be a saved preference, never a process selector.
      const target = this.targetFromInstalled(info);
      if (IS_MAC) target.exactNames = []; // Bundle metadata cannot authorize killing unrelated processes by name.
      const key = target.displayName.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push(target);
    }
    if (websites.length > 0) {
      const chosen = new Set(targets.map((target) => target.bundlePath));
      for (const app of installed) {
        if (!UNCHECKED_BROWSERS.has(app.bundleId?.toLowerCase() ?? '') || chosen.has(app.path) || !isMacAllowlistEligible(app.path)) continue;
        targets.push({ ...this.targetFromInstalled(app), exactNames: [], forWebsites: true });
      }
    }

    this.activeTargets = targets;
    this.isActive = targets.length > 0 || websites.length > 0;
    this.restrictionMode = 'blocklist';
    this.allowedApps = [];
    this.allowedSafariDomains = websites;
    this.chromeSharedWithAllowedWebApp = false;

    if (!this.isActive) {
      this.stopPolling();
      return { success: true };
    }

    await this.killAllBlocked();
    this.startPolling();
    return this.safariProblem ? { success: false, error: this.safariProblem } : { success: true };
  }

  private appLookup(installed: InstalledAppInfo[]): Map<string, InstalledAppInfo> {
    const lookup = new Map<string, InstalledAppInfo>();
    for (const app of installed) {
      if (IS_MAC && !isMacAllowlistEligible(app.path)) continue;
      lookup.set(app.name.toLowerCase(), app);
      lookup.set(path.basename(app.path).replace(/\.(app|exe)$/i, '').toLowerCase(), app);
      if (IS_WINDOWS) {
        const executable = windowsImageName(app.executable || app.path);
        if (executable) lookup.set(executable.toLowerCase(), app);
      }
    }
    return lookup;
  }

  /**
   * Allowlist only application bundles — never arbitrary processes. This
   * deliberately leaves Control available so the person running a session can
   * still stop it. Helper/background processes are not touched.
   */
  async startAllowBlocking(
    appNames: string[],
    safariDomains: string[] = []
  ): Promise<{ success: boolean; error?: string }> {
    if (!Array.isArray(appNames)) return { success: false, error: 'Invalid allowed app list.' };
    const allowed = new Set(
      appNames
        .filter((app): app is string => typeof app === 'string')
        .map((app) => app.startsWith('/') ? path.normalize(app).toLowerCase() : app.replace(/\.(app|exe)$/i, '').trim().toLowerCase())
        .filter(Boolean)
    );
    allowed.add('control');
    // Apps installed since the last search must also be denied by an active allowlist.
    this.cachedApps = null;
    const installed = await this.listInstalledApps();
    this.chromeSharedWithAllowedWebApp = installed.some((app) =>
      app.bundleId?.startsWith('com.google.Chrome.app.') &&
      (allowed.has(path.normalize(app.path).toLowerCase()) || allowed.has(app.name.toLowerCase()))
    );
    const targets: AppTarget[] = [];
    const seenPaths = new Set<string>();
    for (const app of installed) {
      const names = [app.name, path.basename(app.path), app.executable || '']
        .map((name) => name.replace(/\.(app|exe)$/i, '').trim().toLowerCase())
        .filter(Boolean);
      if (allowed.has(path.normalize(app.path).toLowerCase()) || names.some((name) => allowed.has(name))) continue;
      if (this.chromeSharedWithAllowedWebApp && app.bundleId === 'com.google.Chrome') continue;
      if (IS_MAC && !isMacAllowlistEligible(app.path)) continue;

      const pathKey = path.normalize(app.path).toLowerCase();
      if (seenPaths.has(pathKey)) continue;
      seenPaths.add(pathKey);

      const target = this.targetFromInstalled(app);
      // On macOS, allowlist enforcement must be bundle-scoped. Name-only
      // pkill can cross bundle boundaries and terminate native OS processes.
      targets.push(IS_MAC ? { ...target, exactNames: [] } : target);
    }

    this.activeTargets = targets;
    this.isActive = targets.length > 0;
    this.restrictionMode = 'allowlist';
    this.allowedApps = Array.from(allowed);
    this.allowedSafariDomains = normalizeDomainList(safariDomains);

    if (targets.length === 0) {
      this.stopPolling();
      return { success: false, error: 'No other applications were found, so the app allowlist cannot be verified.' };
    }

    const failures = await this.killAllBlocked();
    this.startPolling();
    return failures.length === 0
      ? { success: true }
      : { success: false, error: `Could not close disallowed apps: ${failures.slice(0, 5).join(', ')}.` };
  }

  private targetFromInstalled(info: InstalledAppInfo): AppTarget {
    if (IS_WINDOWS) {
      const baseName = windowsImageName(info.executable || info.path).replace(/\.exe$/i, '');
      const image = windowsImageName(info.executable || info.path);
      const exactNames =
        image && safeProcessName(baseName) && !GENERIC_EXECUTABLES.has(baseName.toLowerCase())
          ? [image]
          : [];
      return {
        displayName: info.name || baseName || image,
        exactNames,
      };
    }

    const bundleName = path.basename(info.path).replace(/\.app$/i, '');
    const exact = new Set<string>();
    if (safeProcessName(bundleName)) exact.add(bundleName);

    const executable = info.executable?.trim();
    if (
      executable &&
      safeProcessName(executable) &&
      !GENERIC_EXECUTABLES.has(executable.toLowerCase())
    ) {
      exact.add(executable);
    }

    return {
      displayName: info.name || bundleName,
      bundlePath: info.path,
      exactNames: Array.from(exact),
    };
  }

  async stopBlocking(): Promise<{ success: boolean; error?: string }> {
    this.isActive = false;
    this.activeTargets = [];
    this.restrictionMode = 'blocklist';
    this.allowedApps = [];
    this.allowedSafariDomains = [];
    this.chromeSharedWithAllowedWebApp = false;
    this.stopPolling();
    return { success: true };
  }

  private startPolling(): void {
    this.stopPolling();
    this.pollTimer = setInterval(() => {
      if (!this.isActive || this.pollBusy) return;
      this.pollBusy = true;
      void this.killAllBlocked()
        .catch(() => undefined)
        .finally(() => {
          this.pollBusy = false;
        });
    }, this.POLL_INTERVAL_MS);
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async killAllBlocked(): Promise<string[]> {
    if (IS_WINDOWS) {
      // One process-table snapshot for the whole poll cycle. Previously each
      // blocked app spawned its own tasklist.exe, which caused the process
      // storm visible in Task Manager.
      const running = await listRunningWindowsProcesses();
      const targets = this.activeTargets.filter((target) =>
        target.exactNames.some((name) => running.has(name.toLowerCase()))
      );
      const results = await Promise.all(
        targets.map(async (target) => {
          return (await this.killApp(target, running).catch(() => false)) ? null : target.displayName;
        })
      );
      return results.filter((name): name is string => !!name);
    }

    const results = await Promise.all(
      this.activeTargets.map(async (target) => {
        return (await this.killApp(target).catch(() => false)) ? null : target.displayName;
      })
    );
    this.safariProblem = await this.enforceSafariAllowlist();
    if (this.safariProblem) results.push('Safari');
    if (this.chromeSharedWithAllowedWebApp) {
      const chromeError = await this.enforceChromeWebAppBoundary();
      if (chromeError) results.push(chromeError);
    }
    return results.filter((name): name is string => !!name);
  }

  /** Chrome web apps share the main Chrome process. Inspect its windows so
   * the permitted web app stays open while ordinary browsing is closed. */
  private async enforceChromeWebAppBoundary(): Promise<string | null> {
    const chrome: AppTarget = {
      displayName: 'Google Chrome',
      bundlePath: '/Applications/Google Chrome.app',
      exactNames: [],
    };
    if (!(await this.targetRunning(chrome))) return null;
    const allowed = this.allowedSafariDomains;
    if (allowed.length === 0) {
      await this.killApp(chrome).catch(() => false);
      return 'Google Chrome (the allowed web app has no permitted website)';
    }
    const checks = allowed.flatMap((domain) => [
      `theURL is "https://${domain}"`,
      `theURL starts with "https://${domain}/"`,
      `theURL starts with "https://${domain}?"`,
    ]).join(' or ');
    const script = `tell application "Google Chrome"
repeat with w in (get windows)
  set permitted to true
  repeat with t in (get tabs of w)
    set theURL to URL of t
    if not (${checks}) then set permitted to false
  end repeat
  if not permitted then close w
end repeat
end tell`;
    try {
      await execFileAsync('/usr/bin/osascript', ['-e', script], { timeout: 5000 });
      return null;
    } catch {
      await this.killApp(chrome).catch(() => false);
      return 'Google Chrome (could not inspect browser windows)';
    }
  }

  /**
   * macOS hosts files cannot express “deny the whole web except these hosts”.
   * Inspect Safari's tabs instead and close Safari if one leaves the mode's
   * hostname allowlist. Other browsers are closed: by the application allowlist,
   * or as UNCHECKED_BROWSERS when apps use a blocklist. Returns a problem the
   * person has to solve, if any.
   */
  private async enforceSafariAllowlist(): Promise<string | null> {
    if (
      !IS_MAC ||
      this.allowedSafariDomains.length === 0 ||
      (this.restrictionMode === 'allowlist' &&
        !this.allowedApps.some((app) => app === 'safari' || app.endsWith('/safari.app')))
    ) return null;

    const safari: AppTarget = {
      displayName: 'Safari',
      bundlePath: '/Applications/Safari.app',
      exactNames: ['Safari'],
    };
    if (!(await this.targetRunning(safari))) return null;

    let rawUrls: string[] = [];
    try {
      const { stdout } = await execFileAsync(
        '/usr/bin/osascript',
        ['-e', `tell application "Safari"
set allURLs to ""
repeat with d in documents
  set allURLs to allURLs & (URL of d) & linefeed
end repeat
return allURLs
end tell`],
        { timeout: 4000 }
      );
      rawUrls = stdout.split(/\r?\n/).map((url) => url.trim()).filter(Boolean);
    } catch {
      await this.killApp(safari).catch(() => false);
      return 'Control could not check Safari’s tabs, so it closed Safari. Allow Control to use Safari in System Settings > Privacy & Security > Automation.';
    }

    const permitted = rawUrls.every((rawUrl) => {
      if (isBlankPage(rawUrl)) return true;
      try {
        const hostname = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
        return this.allowedSafariDomains.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
      } catch {
        return false;
      }
    });
    if (!permitted) await this.killApp(safari).catch(() => false);
    return null;
  }

  private async pgrep(args: string[]): Promise<boolean> {
    try {
      const { stdout } = await execFileAsync('/usr/bin/pgrep', ['-u', String(os.userInfo().uid), ...args], { timeout: 4000 });
      return stdout.trim().length > 0;
    } catch {
      return false;
    }
  }

  private async targetRunning(target: AppTarget): Promise<boolean> {
    if (IS_WINDOWS) {
      if (target.exactNames.length === 0) return false;
      const running = await listRunningWindowsProcesses();
      return target.exactNames.some((name) => running.has(name.toLowerCase()));
    }

    for (const name of target.exactNames) {
      if (await this.pgrep(['-x', escapeRegex(name)])) {
        return true;
      }
    }
    if (target.bundlePath) {
      const pattern = escapeRegex(`${target.bundlePath}/Contents/MacOS/`);
      if (await this.pgrep(['-f', pattern])) return true;
    }
    return false;
  }

  private async signalTarget(target: AppTarget, signal: 'TERM' | 'KILL'): Promise<void> {
    if (IS_WINDOWS) {
      await Promise.all(
        target.exactNames.map((name) =>
          killWindowsProcess(name, signal === 'KILL').catch(() => undefined)
        )
      );
      return;
    }

    const argsBase = [`-${signal}`, '-u', String(os.userInfo().uid)];
    const signals: Promise<unknown>[] = [];
    for (const name of target.exactNames) {
      signals.push(
        execFileAsync('/usr/bin/pkill', [...argsBase, '-x', escapeRegex(name)], { timeout: 4000 }).catch(() => undefined)
      );
    }
    if (target.bundlePath) {
      const pattern = escapeRegex(`${target.bundlePath}/Contents/MacOS/`);
      signals.push(
        execFileAsync('/usr/bin/pkill', [...argsBase, '-f', pattern], { timeout: 4000 }).catch(
          () => undefined
        )
      );
    }
    await Promise.all(signals);
  }

  private async waitUntilStopped(target: AppTarget, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!(await this.targetRunning(target))) return true;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return !(await this.targetRunning(target));
  }

  private async killApp(target: AppTarget, windowsSnapshot?: Set<string>): Promise<boolean> {
    if (IS_WINDOWS) {
      return this.killWindowsApp(
        target,
        windowsSnapshot ?? (await listRunningWindowsProcesses())
      );
    }

    const wasRunning = await this.targetRunning(target);
    if (!wasRunning) return true;

    await this.signalTarget(target, 'TERM');
    if (await this.waitUntilStopped(target, this.TERM_GRACE_MS)) {
      this.emitKill(target.displayName);
      return true;
    }

    await this.signalTarget(target, 'KILL');
    if (await this.waitUntilStopped(target, 1200)) {
      this.emitKill(target.displayName);
      return true;
    }
    return false;
  }

  /**
   * Windows kill path. Uses the shared snapshot so a 20-app blocklist does not
   * start 20 tasklist/taskkill storms. Graceful close first, then one forced
   * pass; only apps that were actually running are signalled.
   */
  private async killWindowsApp(target: AppTarget, snapshot: Set<string>): Promise<boolean> {
    const names = target.exactNames.filter((name) => snapshot.has(name.toLowerCase()));
    if (names.length === 0) return true;

    await Promise.all(
      names.map((name) => killWindowsProcess(name, false).catch(() => undefined))
    );

    await new Promise((resolve) => setTimeout(resolve, this.WINDOWS_TERM_GRACE_MS));

    let running = await listRunningWindowsProcesses({ force: true });
    let remaining = names.filter((name) => running.has(name.toLowerCase()));
    if (remaining.length > 0) {
      await Promise.all(
        remaining.map((name) => killWindowsProcess(name, true).catch(() => undefined))
      );
      await new Promise((resolve) => setTimeout(resolve, 250));
      running = await listRunningWindowsProcesses({ force: true });
      remaining = names.filter((name) => running.has(name.toLowerCase()));
    }

    invalidateWindowsProcessSnapshot();
    if (remaining.length === 0) {
      this.emitKill(target.displayName);
      return true;
    }
    return false;
  }

  // ── Distraction-autopsy hook ──────────────────────────────────────────
  // Called once per app actually terminated while blocking is active, so the
  // main process can log what tried to pull the user away (see rooms/activity
  // note: site blocks are DNS-level and cannot observe attempts).
  private killListener: ((appName: string) => void) | null = null;

  /** Register (or clear with null) the kill listener. Rendered harmless when unset. */
  setKillListener(listener: ((appName: string) => void) | null): void {
    this.killListener = listener;
  }

  private emitKill(appName: string): void {
    if (!this.isActive) return;
    try {
      this.killListener?.(appName);
    } catch {
      /* listener must never break enforcement */
    }
  }

  async isAppRunning(appName: string): Promise<boolean> {
    const cleanName = appName.replace(/\.(app|exe)$/i, '').trim();
    if (!safeProcessName(cleanName)) return false;
    return this.targetRunning({ displayName: cleanName, exactNames: [cleanName] });
  }

  async getRunningApps(): Promise<string[]> {
    const running: string[] = [];
    for (const target of this.activeTargets) {
      if (await this.targetRunning(target)) {
        running.push(target.displayName);
      }
    }
    return running;
  }

  // ── Installed app discovery (Spotlight-powered + filesystem merge) ──────

  async listInstalledApps(): Promise<InstalledAppInfo[]> {
    if (this.cachedApps) return this.cachedApps;

    if (IS_WINDOWS) {
      const apps = await listWindowsInstalledApps();
      const seen = new Set<string>();
      const deduped = apps
        .filter((a) => {
          if (GENERIC_EXECUTABLES.has(windowsBaseName(a.path).toLowerCase())) return false;
          const key = a.path.toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      if (deduped.length) this.cachedApps = deduped;
      this.cachedAppsAt = Date.now();
      return deduped;
    }

    let apps: InstalledAppInfo[] = [];

    // 1. Filesystem scan of standard app directories
    for (const dir of APP_SEARCH_DIRS()) {
      try {
        if (!fs.existsSync(dir)) continue;
        for (const entry of fs.readdirSync(dir)) {
          if (entry.endsWith('.app')) {
            const appPath = path.join(dir, entry);
            const fallback = entry.replace(/\.app$/i, '');
            const info = appInfoFromBundle(appPath, fallback);
            apps.push({
              name: info.name,
              path: appPath,
              ...(info.bundleId ? { bundleId: info.bundleId } : {}),
              ...(info.executable ? { executable: info.executable } : {}),
            });
          }
        }
      } catch {
        /* unreadable app directory */
      }
    }

    // 2. Spotlight search merge
    try {
      const { stdout } = await withTimeout(
        execAsync(`mdfind "kMDItemContentType == 'com.apple.application-bundle'" 2>/dev/null`),
        5000
      );
      const paths = stdout.split('\n').filter((p) => p.trim().endsWith('.app'));
      for (const appPath of paths) {
        const fallback = path.basename(appPath).replace(/\.app$/i, '');
        const info = appInfoFromBundle(appPath, fallback);
        apps.push({
          name: info.name,
          path: appPath,
          ...(info.bundleId ? { bundleId: info.bundleId } : {}),
          ...(info.executable ? { executable: info.executable } : {}),
        });
      }
    } catch {
      /* Spotlight is optional */
    }

    // Deduplicate and sort
    const seen = new Set<string>();
    apps = apps
      .filter((a) => {
        if (seen.has(a.path)) return false;
        seen.add(a.path);
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    this.cachedApps = apps;
    return apps;
  }

  async searchInstalledApps(query: string): Promise<InstalledAppInfo[]> {
    if (typeof query !== 'string') query = '';
    const apps = (await this.listInstalledApps()).filter((app) => !IS_MAC || isMacAllowlistEligible(app.path));
    const q = query.trim().toLowerCase();
    const results = q ? apps
      .map(app => ({
        app,
        names: [app.name, path.basename(app.path).replace(/\.(app|exe)$/i, '')].map(name => name.toLowerCase()),
      }))
      .filter(({ names }) => names.some(name => name.includes(q)))
      .sort((a, b) => Number(b.names.includes(q)) - Number(a.names.includes(q)))
      .slice(0, 10)
      .map(({ app }) => app) : apps.slice(0, 10);

    // Attach real app icons (data URLs): on macOS from the bundle's .icns,
    // on Windows via the native icon reader supplied by the main process.
    await Promise.all(
      results.map(async (result) => {
        try {
          const cached = this.cachedAppsIcons.get(result.path);
          if (cached !== undefined) {
            result.icon = cached;
            return;
          }
          const icon = IS_WINDOWS
            ? this.iconProvider
              ? await this.iconProvider(result.path)
              : ''
            : pngFromBundle(result.path);
          result.icon = icon || '';
          this.cachedAppsIcons.set(result.path, result.icon);
        } catch {
          this.cachedAppsIcons.set(result.path, '');
        }
      })
    );

    return results;
  }

  getStatus(): AppBlockerStatus {
    const chosen = this.activeTargets.filter((target) => !target.forWebsites);
    return {
      isActive: this.isActive,
      blockedApps: chosen.map((target) => target.displayName),
      blockedCount: chosen.length,
      restrictionMode: this.restrictionMode,
      allowedApps: this.allowedApps,
      allowedSafariDomains: this.allowedSafariDomains,
    };
  }
}

export const appBlocker = new AppBlocker();
export const blocker = new DistractionBlocker();
