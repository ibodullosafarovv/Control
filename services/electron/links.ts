import { shell } from 'electron';
import { validatedHandle } from './validatedIpc';

/** Opens a link somebody clicked in a note. The contract only lets web and mail addresses through. */
export function registerLinkIpc(): void {
  validatedHandle('control:openLink', async url => {
    await shell.openExternal(url);
    return true;
  });
}
