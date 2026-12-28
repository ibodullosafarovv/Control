import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { contracts, type Args, type Channel, type Reply } from './ipcContracts';
import { bounded } from './validation';

const renderers = new WeakMap<Renderer, { document: string; capture: boolean }>();
type Renderer = Pick<WebContents, 'on' | 'setWindowOpenHandler'>;
export function bindRenderer(contents: Renderer, document: string, capture = false): void {
  const url = new URL(document);
  renderers.set(contents, { document: url.protocol + '//' + url.host + url.pathname, capture });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  contents.on('will-redirect', event => event.preventDefault());
}

function authorized(event: IpcMainEvent | IpcMainInvokeEvent, channel: Channel): boolean {
  const renderer = renderers.get(event.sender);
  const frame = event.senderFrame;
  if (!renderer || !frame || frame !== event.sender.mainFrame ||
      (renderer.capture && channel !== 'control:saveQuickNote')) return false;
  const url = new URL(frame.url);
  return url.protocol + '//' + url.host + url.pathname === renderer.document;
}

export function validatedSyncHandle<C extends 'control:commitWorkspace' | 'control:restoreBackup' | 'control:spazioSave' | 'control:google:saveApplied'>(channel: C, handler: (...args: Args<C>) => boolean): void {
  const accepts = (args: unknown[]): args is Args<C> => contracts[channel].accepts(args);
  ipcMain.on(channel, (event, ...args: unknown[]) => {
    try {
      event.returnValue = authorized(event, channel) && accepts(args) && handler(...args);
    } catch {
      event.returnValue = false;
    }
  });
}

export function validatedHandle<C extends Channel>(channel: C, handler: (...args: Args<C>) => Reply<C> | Promise<Reply<C>>) {
  const contract = contracts[channel];
  ipcMain.handle(channel, async (event, ...args: unknown[]) => {
    try {
      if (!authorized(event, channel)) return contract.failure('Unauthorized IPC sender.');
      const accepts = (v: unknown[]): v is Args<C> => contract.accepts(v);
      if (!accepts(args)) return contract.failure(
        /plannerMd|Obsidian|tasksMd/.test(channel) ? 'Invalid request or vault. Choose the folder in Settings.' : 'Invalid request.'
      );
      const result: unknown = await handler(...args);
      if (bounded(result) && contract.output(result)) return result;
      return contract.failure('Invalid IPC response.');
    } catch {
      return contract.failure('The operation could not be completed.');
    }
  });
}
