import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { dataPath } from './platform';
import { line } from './validation';

export function localPath(v: unknown): v is string {
  if (!line(v) || !path.isAbsolute(v) || v !== v.trim() || /^[\\/]{2}/.test(v)) return false;
  if (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(v)) return false;
  const tail = v.slice(path.parse(v).root.length);
  return !!tail && tail.split(/[\\/]/).every(part => part && part !== '.' && part !== '..' &&
    !/[:*?"<>|]/.test(part) && !/[. ]$/.test(part) && !/^(con|aux|nul|prn|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}

export function readText(file: string, max = 1_048_576): string {
  // Nonblocking open also handles a FIFO substituted between checks.
  if (!fs.lstatSync(file).isFile()) throw new Error('Expected a regular file.');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > max) throw new Error('File exceeds the supported size.');
    const buffer = Buffer.alloc(stat.size + 1);
    let used = 0;
    while (used < buffer.length) {
      const n = fs.readSync(fd, buffer, used, buffer.length - used, null);
      if (!n) break;
      used += n;
    }
    if (used > stat.size) throw new Error('File changed while reading.');
    return buffer.toString('utf8', 0, used);
  } finally { fs.closeSync(fd); }
}

/** `durable` also forces the bytes to the disk, so a power cut cannot leave an empty file behind. */
export function atomicText(file: string, content: string | Buffer, durable = false): void {
  const tmp = path.join(path.dirname(file), '.control-' + randomUUID() + '.tmp');
  try {
    fs.writeFileSync(tmp, content, { flag: 'wx', mode: 0o600, flush: durable });
    fs.renameSync(tmp, file);
  } finally { fs.rmSync(tmp, { force: true }); }
  if (!durable || process.platform === 'win32') return;
  try {
    const dir = fs.openSync(path.dirname(file), 'r');
    try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
  } catch { /* Some file systems cannot sync a folder; the file itself is safe. */ }
}

// Authority comes only from the native picker, and is remembered in a file of its
// own. Preferences and backups name a vault, but can never authorize one. The
// device number is left out because macOS changes it when a disk is reconnected.
interface Grant { root: string; ino: number; born: number }
const grantFile = () => dataPath('vault-grant.json');
let grant: Grant | null | undefined;

function readGrant(): Grant | null {
  try {
    const { root, ino, born } = JSON.parse(readText(grantFile(), 65_536)) as Grant;
    return localPath(root) && typeof ino === 'number' && typeof born === 'number' ? { root, ino, born } : null;
  } catch { return null; }
}

const currentGrant = () => grant === undefined ? (grant = readGrant()) : grant;

export function selectVault(selected: string): string {
  const root = fs.realpathSync(selected);
  if (!localPath(root)) throw new Error('Select a local folder.');
  const stat = fs.statSync(root);
  if (!stat.isDirectory()) throw new Error('Select a folder.');
  grant = { root, ino: stat.ino, born: stat.birthtimeMs };
  try {
    fs.mkdirSync(path.dirname(grantFile()), { recursive: true });
    atomicText(grantFile(), JSON.stringify(grant), true);
  } catch (error) {
    // An older grant must not come back after a restart.
    fs.rmSync(grantFile(), { force: true });
    console.warn('Could not remember the Obsidian folder:', error);
  }
  return root;
}

/** Forget what is in memory, as a restart does. */
export function reloadVaultGrant(): void { grant = undefined; }

export function vaultChild(root: string, ...parts: string[]): string {
  const allowed = currentGrant();
  if (!allowed || root !== allowed.root || fs.realpathSync(root) !== root) throw new Error('Choose your vault in Settings.');
  const stat = fs.statSync(root);
  if (stat.ino !== allowed.ino || stat.birthtimeMs !== allowed.born) throw new Error('Choose your vault again.');
  let dir = root;
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || /[\\/:]/.test(part)) throw new Error('Invalid vault path.');
    dir = path.join(dir, part);
    if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Linked vault paths are unsupported.');
  }
  return dir;
}

export function canUseVault(root: string): boolean {
  try { vaultChild(root); return true; } catch { return false; }
}
export function openableVaultPath(target: string): boolean {
  const allowed = currentGrant();
  if (!allowed || !localPath(target)) return false;
  const rel = path.relative(allowed.root, target);
  try {
    const resolved = vaultChild(allowed.root, ...(rel ? rel.split(path.sep) : []));
    const stat = fs.lstatSync(resolved);
    return resolved === target && (stat.isDirectory() || (stat.isFile() && /\.md$/i.test(target)));
  } catch { return false; }
}
