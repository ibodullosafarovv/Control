import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { BrowserWindow } from 'electron';
import type { SpazioDispatch, SpazioReply, SpazioRequest } from '../src/types/spazio';
import { bool, id, isRecord, list, literal, optional, shape, stringOf } from './validation';

const uuid = stringOf(36, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const title = stringOf(500, /^[^\x00-\x1f\x7f]+$/);
const action = literal('list', 'candidates', 'create', 'link', 'rename', 'complete', 'unlink', 'delete', 'open', 'focus');
const requestShape = shape<SpazioRequest>({
  version,
  action, projectId: uuid, taskId: optional(id), revision: optional(uuid),
  title: optional(title), completed: optional(bool), modeId: optional(id), query: optional(stringOf(200)),
});

function version(value: unknown): value is 1 { return value === 1; }

const fields: Record<SpazioRequest['action'], readonly string[]> = {
  list: [], candidates: ['query'], create: ['taskId', 'title', 'modeId'],
  link: ['taskId', 'revision'], rename: ['taskId', 'revision', 'title'],
  complete: ['taskId', 'revision', 'completed'], unlink: ['taskId', 'revision'],
  delete: ['taskId', 'revision'], open: ['taskId'], focus: ['taskId', 'revision', 'modeId'],
};

export function isSpazioRequest(value: unknown): value is SpazioRequest {
  if (!requestShape(value) || !isRecord(value)) return false;
  if (Object.keys(value).some(key => !['version', 'action', 'projectId', ...fields[value.action]].includes(key))) return false;
  switch (value.action) {
    case 'list':
    case 'candidates': return true;
    case 'create': return !!value.taskId?.startsWith('task-spazio-') && uuid(value.taskId.slice(12)) && !!value.title?.trim();
    case 'open': return !!value.taskId;
    case 'focus': return value.taskId === undefined ? !!value.modeId && value.revision === undefined : !!value.revision;
    case 'rename': return !!value.taskId && !!value.revision && !!value.title?.trim();
    case 'complete': return !!value.taskId && !!value.revision && typeof value.completed === 'boolean';
    default: return !!value.taskId && !!value.revision;
  }
}

const summary = shape({ id, title: stringOf(1000), completed: bool, revision: uuid, modeId: optional(id) });
export const isSpazioReply = shape<SpazioReply>({
  version, ok: bool, error: optional(stringOf(1000)), tasks: optional(list(summary, 10_000)),
  modes: optional(list(shape({ id, name: stringOf(1000) }), 10_000)),
});
export const spazioDispatchId = uuid;
export function spazioError(error: string): SpazioReply {
  return { version: 1, ok: false, error: error.slice(0, 1000) };
}

interface Pending {
  socket: net.Socket;
  window: BrowserWindow;
  timer: NodeJS.Timeout;
}

export class SpazioBridge {
  private server?: net.Server;
  private readyWindow?: BrowserWindow;
  private readonly clients = new Set<net.Socket>();
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly getWindow: () => BrowserWindow | null) {}

  ready(): boolean {
    const window = this.getWindow();
    if (!window || window.isDestroyed()) return false;
    if (this.readyWindow === window) return true;
    this.readyWindow = window;
    window.webContents.once('did-start-loading', () => {
      if (this.readyWindow === window) this.readyWindow = undefined;
    });
    return true;
  }

  reply(id: string, result: SpazioReply): boolean {
    const pending = this.pending.get(id);
    if (!pending || pending.window !== this.getWindow()) return false;
    this.finish(id, result);
    return true;
  }

  start(): void {
    if (process.platform !== 'darwin' || this.server) return;
    const uid = process.getuid!();
    const directory = `/tmp/control-spazio-${uid}`;
    const address = path.join(directory, 'bridge.sock');
    try {
      try { fs.mkdirSync(directory, { mode: 0o700 }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      const stat = fs.lstatSync(directory);
      if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o777) !== 0o700) {
        throw new Error('The socket directory must be private and owned by the current user.');
      }
      const listen = () => {
        if (this.server !== server) return;
        server.listen(address, () => {
          try { fs.chmodSync(address, 0o600); }
          catch (error) {
            console.warn('Could not set Spazio socket permissions:', error);
            this.stop();
          }
        });
      };
      const server = net.createServer(socket => this.accept(socket));
      this.server = server;
      server.maxConnections = 16;
      server.on('error', error => console.warn('Spazio bridge unavailable:', error));

      const previous = fs.lstatSync(address, { throwIfNoEntry: false });
      if (!previous) {
        listen();
      } else {
        if (!previous.isSocket() || previous.uid !== uid) throw new Error('Invalid bridge socket.');
        const probe = net.createConnection(address);
        probe.once('connect', () => probe.destroy());
        probe.once('error', (error: NodeJS.ErrnoException) => {
          if (error.code !== 'ECONNREFUSED' || this.server !== server) return;
          try {
            const current = fs.lstatSync(address, { throwIfNoEntry: false });
            if (current?.ino === previous.ino) fs.unlinkSync(address);
            listen();
          } catch (error) { console.warn('Could not recover the Spazio socket:', error); }
        });
      }
    } catch (error) {
      console.warn('Spazio bridge unavailable:', error);
    }
  }

  stop(): void {
    for (const id of this.pending.keys()) this.finish(id, spazioError('Control is quitting.'));
    for (const socket of this.clients) socket.destroy();
    this.server?.close();
    this.server = undefined;
  }

  private accept(socket: net.Socket): void {
    this.clients.add(socket);
    socket.setTimeout(3000, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    socket.once('close', () => this.clients.delete(socket));
    let input = Buffer.alloc(0);
    const receive = (chunk: Buffer) => {
      if (input.length + chunk.length > 8192) {
        socket.end(JSON.stringify(spazioError('Request is too large.')));
        socket.off('data', receive);
        return;
      }
      input = Buffer.concat([input, chunk]);
      const newline = input.indexOf(10);
      if (newline < 0) return;
      socket.off('data', receive);
      let request: unknown;
      try { if (newline === input.length - 1) request = JSON.parse(input.toString('utf8', 0, newline)); }
      catch { /* malformed request */ }
      if (!isSpazioRequest(request)) {
        socket.end(JSON.stringify(spazioError('Invalid Spazio request.')));
        return;
      }
      this.dispatch(socket, request);
    };
    socket.on('data', receive);
  }

  private dispatch(socket: net.Socket, request: SpazioRequest): void {
    const window = this.getWindow();
    if (!window || window.isDestroyed() || window !== this.readyWindow) {
      socket.end(JSON.stringify(spazioError('Control is starting. Try again in a moment.')));
      return;
    }
    if (request.action === 'open' || request.action === 'focus') {
      if (window.isMinimized()) window.restore();
      if (!window.isVisible()) window.show();
      window.focus();
    }
    socket.setTimeout(0);
    const id = randomUUID();
    const duration = request.action === 'focus' ? 45_000 : 4_000;
    const payload: SpazioDispatch = { id, deadline: Date.now() + duration, request };
    const timer = setTimeout(() => this.finish(id, spazioError('Control did not confirm the request. Refresh before retrying.')), duration);
    this.pending.set(id, { socket, window, timer });
    socket.once('close', () => {
      clearTimeout(timer);
      this.pending.delete(id);
    });
    try { window.webContents.send('control:spazioRequest', payload); }
    catch { this.finish(id, spazioError('The Control window is unavailable.')); }
  }

  private finish(id: string, result: SpazioReply): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(id);
    pending.socket.end(JSON.stringify(result));
    pending.socket.setTimeout(3000, () => pending.socket.destroy());
  }
}
