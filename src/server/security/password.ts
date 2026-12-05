import { fromBase64Url, randomBytes, timingSafeEqual, toBase64Url } from '../lib/crypto';

/**
 * PBKDF2-HMAC-SHA256 via Web Crypto (native in workerd).
 * 100,000 iterations is BELOW the current OWASP recommendation (600,000 for PBKDF2-SHA256) and still costs ~40 ms in
 * local workerd, above the 10 ms Workers Free CPU budget. It is a provisional Phase 1 setting pending a decision
 * (see docs/SECURITY.md "Password hashing decision"). The stored format is versioned and needsRehash() upgrades hashes
 * on next successful login, so the cost can be raised without breaking existing accounts.
 */
export const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const KEY_BITS = 256;
const PREFIX = 'pbkdf2-sha256';

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password.normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    key,
    KEY_BITS,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await derive(password, salt, iterations);
  return `${PREFIX}$${iterations}$${toBase64Url(salt)}$${toBase64Url(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== PREFIX) return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > PBKDF2_ITERATIONS) return false;
  const salt = fromBase64Url(parts[2]!);
  const expected = fromBase64Url(parts[3]!);
  const actual = await derive(password, salt, iterations);
  return timingSafeEqual(actual, expected);
}

/** A valid hash of a random secret, used to equalise timing for unknown accounts. */
let dummyHash: Promise<string> | null = null;
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword(toBase64Url(randomBytes(18)));
  await verifyPassword(password, await dummyHash);
}

export function needsRehash(stored: string): boolean {
  const iterations = Number(stored.split('$')[1]);
  return iterations !== PBKDF2_ITERATIONS;
}
