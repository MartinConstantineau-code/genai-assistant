// Passphrase-based encryption for backup exports (WebCrypto AES-GCM).
//
// Format v2 stamps the PBKDF2 iteration count into the payload so the work
// factor can rise without breaking older backups: v1 files (fixed 120k) still
// decrypt, new exports derive at 600k per current OWASP guidance.

const ENC_PREFIX_V1 = 'nova-enc-v1';
const ENC_PREFIX_V2 = 'nova-enc-v2';
const ITERATIONS_V1 = 120_000;
const ITERATIONS_V2 = 600_000;
// Iterations are attacker-controlled inside a crafted backup file: the floor
// refuses weakened derivations, the cap keeps a malicious file from hanging
// the device in a key-derive loop.
const MIN_ITERATIONS = 100_000;
const MAX_ITERATIONS = 2_000_000;

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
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
  const key = await deriveKey(passphrase, salt, ITERATIONS_V2);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    new TextEncoder().encode(plaintext)
  );
  return (
    ENC_PREFIX_V2 +
    '.' +
    String(ITERATIONS_V2) +
    '.' +
    b64encode(salt) +
    '.' +
    b64encode(iv) +
    '.' +
    b64encode(new Uint8Array(cipher))
  );
}

export function isEncryptedBackup(text: string): boolean {
  return text.startsWith(ENC_PREFIX_V1 + '.') || text.startsWith(ENC_PREFIX_V2 + '.');
}

/** Returns the decrypted plaintext, or null when the passphrase is wrong or
 *  the payload is corrupt. */
export async function decryptBackup(payload: string, passphrase: string): Promise<string | null> {
  try {
    const parts = payload.trim().split('.');
    let iterations: number;
    let saltPart: string, ivPart: string, dataPart: string;
    if (parts.length === 4 && parts[0] === ENC_PREFIX_V1) {
      iterations = ITERATIONS_V1;
      [saltPart, ivPart, dataPart] = [parts[1], parts[2], parts[3]];
    } else if (parts.length === 5 && parts[0] === ENC_PREFIX_V2) {
      iterations = Number(parts[1]);
      if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
        return null;
      }
      [saltPart, ivPart, dataPart] = [parts[2], parts[3], parts[4]];
    } else {
      return null;
    }
    const salt = b64decode(saltPart);
    const iv = b64decode(ivPart);
    const data = b64decode(dataPart);
    const key = await deriveKey(passphrase, salt, iterations);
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
