import { safeStorage } from 'electron';
import { unavailableCipher, type Cipher } from './google/credentials';

function resolveSafeStorageCipher(): Cipher {
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return {
        secure: true,
        encrypt: (plain) => {
          try { return safeStorage.encryptString(plain.toString('utf-8')); } catch { return null; }
        },
        decrypt: (data) => {
          try {
            return Buffer.from(safeStorage.decryptString(data), 'utf-8');
          } catch {
            return null;
          }
        },
      };
    }
  } catch {
    /* fall through: nothing is stored without OS encryption */
  }
  return unavailableCipher;
}

/**
 * macOS can prompt for Keychain access even during the availability check, so
 * the cipher is resolved only when there is something to encrypt or decrypt.
 * Electron's safeStorage must only be used after `app` is ready.
 */
export function makeSafeStorageCipher(): Cipher {
  let cipher: Cipher | undefined;
  const getCipher = () => (cipher ??= resolveSafeStorageCipher());
  return {
    get secure() { return getCipher().secure; },
    get refusePlain() { return getCipher().refusePlain; },
    encrypt: (plain) => getCipher().encrypt(plain),
    decrypt: (data) => getCipher().decrypt(data),
  };
}
