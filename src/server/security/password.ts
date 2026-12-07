import { argon2, randomBytes as nodeRandomBytes, timingSafeEqual as nodeTimingSafeEqual } from 'node:crypto';
import { fromBase64Url, randomBytes, timingSafeEqual, toBase64Url } from '../lib/crypto';

/**
 * Password hashing for the self-hosted server.
 *
 * Current: Argon2id (RFC 9106) via Node's OpenSSL implementation, stored as a standard PHC string:
 *   $argon2id$v=19$m=65536,t=3,p=1$<salt>$<hash>
 * Parameters exceed OWASP's minimum (m=19 MiB, t=2, p=1). They are the documented RFC 9106 "second recommended"
 * memory size with p=1 to bound per-login memory to 64 MiB; login is rate limited.
 *
 * Legacy: Phase 1 PBKDF2-SHA256 hashes (`pbkdf2-sha256$<iter>$<salt>$<hash>`) remain verifiable and are rehashed
 * to Argon2id on the next successful login (needsRehash), so no account needs a reset.
 */

export const ARGON2 = { memory: 65536, passes: 3, parallelism: 1, tagLength: 32 } as const;

/** Lower-cost parameters for automated tests only. Never used by the server. */
let params: { memory: number; passes: number; parallelism: number; tagLength: number } = { ...ARGON2 };
export function __setArgon2ParamsForTests(p: typeof params) {
  params = p;
}

function argon2id(password: string, salt: Uint8Array, p: typeof params): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    argon2(
      'argon2id',
      { message: Buffer.from(password.normalize('NFKC'), 'utf8'), nonce: salt, parallelism: p.parallelism, tagLength: p.tagLength, memory: p.memory, passes: p.passes },
      (err, key) => (err ? reject(err) : resolve(key)),
    ),
  );
}

const b64 = (buf: Uint8Array) => Buffer.from(buf).toString('base64').replace(/=+$/, '');
const unb64 = (s: string) => Buffer.from(s, 'base64');

export async function hashPassword(password: string): Promise<string> {
  const salt = nodeRandomBytes(16);
  const hash = await argon2id(password, salt, params);
  return `$argon2id$v=19$m=${params.memory},t=${params.passes},p=${params.parallelism}$${b64(salt)}$${b64(hash)}`;
}

interface Argon2Phc {
  memory: number;
  passes: number;
  parallelism: number;
  salt: Buffer;
  hash: Buffer;
}

function parseArgon2(stored: string): Argon2Phc | null {
  const m = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/.exec(stored);
  if (!m) return null;
  const [memory, passes, parallelism] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // Refuse absurd or weakened parameters stored in the database.
  if (memory < 8192 || memory > 1_048_576 || passes < 1 || passes > 10 || parallelism < 1 || parallelism > 8) return null;
  return { memory, passes, parallelism, salt: unb64(m[4]!), hash: unb64(m[5]!) };
}

/* ------------------------------ Legacy PBKDF2 ------------------------------ */

const LEGACY_PREFIX = 'pbkdf2-sha256';

async function verifyLegacyPbkdf2(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== LEGACY_PREFIX) return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 1_000_000) return false;
  const salt = fromBase64Url(parts[2]!);
  const expected = fromBase64Url(parts[3]!);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
  return timingSafeEqual(bits, expected);
}

/** Test helper: produce a Phase 1 style hash to exercise the upgrade path. */
export async function legacyPbkdf2Hash(password: string, iterations = 100_000): Promise<string> {
  const salt = randomBytes(16);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
  return `${LEGACY_PREFIX}$${iterations}$${toBase64Url(salt)}$${toBase64Url(bits)}`;
}

/* --------------------------------- Public ---------------------------------- */

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (stored.startsWith(`${LEGACY_PREFIX}$`)) return verifyLegacyPbkdf2(password, stored);
  const phc = parseArgon2(stored);
  if (!phc) return false;
  const actual = await argon2id(password, phc.salt, { memory: phc.memory, passes: phc.passes, parallelism: phc.parallelism, tagLength: phc.hash.length });
  return actual.length === phc.hash.length && nodeTimingSafeEqual(actual, phc.hash);
}

export function needsRehash(stored: string): boolean {
  const phc = parseArgon2(stored);
  return !phc || phc.memory !== params.memory || phc.passes !== params.passes || phc.parallelism !== params.parallelism;
}

/** A valid hash of a random secret, used to equalise timing for unknown or disabled accounts. */
let dummyHash: Promise<string> | null = null;
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword(toBase64Url(randomBytes(18)));
  await verifyPassword(password, await dummyHash);
}
