import { shell } from 'electron';
import { validatedHandle } from './validatedIpc';

/**
 * Opens Control's published legal pages in the system browser. The renderer can
 * only name a document; the URLs are fixed here so it can never open anything else.
 */
export const LEGAL_URLS = {
  privacy: 'https://control.ibodullo.dev/privacy/',
  terms: 'https://control.ibodullo.dev/terms/',
} as const;

export type LegalDocument = keyof typeof LEGAL_URLS;

export const isLegalDocument = (value: unknown): value is LegalDocument =>
  value === 'privacy' || value === 'terms';

export async function openLegalDocument(doc: LegalDocument): Promise<boolean> {
  try {
    await shell.openExternal(LEGAL_URLS[doc]);
    return true;
  } catch {
    return false;
  }
}

export function registerLegalIpc(): void {
  validatedHandle('control:legal:open', openLegalDocument);
}
