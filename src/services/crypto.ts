// Passphrase-based encryption for backup exports (WebCrypto AES-GCM).

const ENC_PREFIX = 'nova-enc-v1';

async function deriveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: 120_000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function b64encode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function b64decode(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function encryptBackup(plaintext: string, passphrase: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    new TextEncoder().encode(plaintext)
  );
  return (
    ENC_PREFIX +
    '.' +
    b64encode(salt) +
    '.' +
    b64encode(iv) +
    '.' +
    b64encode(new Uint8Array(cipher))
  );
}

export function isEncryptedBackup(text: string): boolean {
  return text.startsWith(ENC_PREFIX + '.');
}

/** Returns the decrypted plaintext, or null when the passphrase is wrong or
 *  the payload is corrupt. */
export async function decryptBackup(payload: string, passphrase: string): Promise<string | null> {
  try {
    const parts = payload.trim().split('.');
    if (parts.length !== 4 || parts[0] !== ENC_PREFIX) return null;
    const salt = b64decode(parts[1]);
    const iv = b64decode(parts[2]);
    const data = b64decode(parts[3]);
    const key = await deriveKey(passphrase, salt);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      data as BufferSource
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

/** PIN lock helpers — SHA-256 hashed, never stored in plaintext. */
export async function hashPin(pin: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('nova-pin:' + pin));
  return b64encode(new Uint8Array(digest));
}
