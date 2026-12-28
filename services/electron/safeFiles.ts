import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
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

// Authority comes only from the native picker. Persisted preferences name a vault,
// but can never authorize one. Re-check the directory identity on every access.
let grant: { root: string; dev: number; ino: number } | undefined;
export function selectVault(selected: string): string {
  const root = fs.realpathSync(selected);
  if (!localPath(root)) throw new Error('Select a local folder.');
  const stat = fs.statSync(root);
  if (!stat.isDirectory()) throw new Error('Select a folder.');
  grant = { root, dev: stat.dev, ino: stat.ino };
  return root;
}

export function vaultChild(root: string, ...parts: string[]): string {
  if (!grant || root !== grant.root || fs.realpathSync(root) !== root) throw new Error('Choose your vault in Settings.');
  const stat = fs.statSync(root);
  if (stat.dev !== grant.dev || stat.ino !== grant.ino) throw new Error('Choose your vault again.');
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
  if (!grant || !localPath(target)) return false;
  const rel = path.relative(grant.root, target);
  try {
    const resolved = vaultChild(grant.root, ...(rel ? rel.split(path.sep) : []));
    const stat = fs.lstatSync(resolved);
    return resolved === target && (stat.isDirectory() || (stat.isFile() && /\.md$/i.test(target)));
  } catch { return false; }
}
