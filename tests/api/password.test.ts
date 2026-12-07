import { describe, expect, it } from 'vitest';
import { ARGON2, hashPassword, legacyPbkdf2Hash, needsRehash, verifyPassword, __setArgon2ParamsForTests } from '../../src/server/security/password';
import './harness';

describe('password hashing', () => {
  it('hashes with Argon2id in PHC format with a random salt, and verifies', async () => {
    const a = await hashPassword('correct horse battery staple');
    const b = await hashPassword('correct horse battery staple');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^\$argon2id\$v=19\$m=\d+,t=\d+,p=\d+\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/);
    expect(await verifyPassword('correct horse battery staple', a)).toBe(true);
    expect(await verifyPassword('correct horse battery stapl', a)).toBe(false);
  });

  it('production parameters meet or exceed the OWASP Argon2id baseline', () => {
    expect(ARGON2.memory).toBeGreaterThanOrEqual(19 * 1024);
    expect(ARGON2.passes).toBeGreaterThanOrEqual(2);
    expect(ARGON2.parallelism).toBe(1);
  });

  it('verifies a hash made with the production parameters', async () => {
    __setArgon2ParamsForTests({ ...ARGON2 });
    try {
      const h = await hashPassword('production-param-check');
      expect(h).toContain('m=65536,t=3,p=1');
      expect(await verifyPassword('production-param-check', h)).toBe(true);
      expect(needsRehash(h)).toBe(false);
    } finally {
      __setArgon2ParamsForTests({ memory: 8192, passes: 1, parallelism: 1, tagLength: 32 });
    }
  });

  it('still verifies Phase 1 PBKDF2 hashes and flags them for upgrade', async () => {
    const legacy = await legacyPbkdf2Hash('phase-one-password', 100_000);
    expect(legacy.startsWith('pbkdf2-sha256$100000$')).toBe(true);
    expect(await verifyPassword('phase-one-password', legacy)).toBe(true);
    expect(await verifyPassword('wrong-password', legacy)).toBe(false);
    expect(needsRehash(legacy)).toBe(true);
  });

  it('rejects malformed or weakened hashes', async () => {
    expect(await verifyPassword('x', 'plain-text')).toBe(false);
    const weakLegacy = (await legacyPbkdf2Hash('pw-value-123456', 100_000)).replace('$100000$', '$1000$');
    expect(await verifyPassword('pw-value-123456', weakLegacy)).toBe(false);
    const weakArgon = (await hashPassword('pw-value-123456')).replace(/m=\d+/, 'm=1024');
    expect(await verifyPassword('pw-value-123456', weakArgon)).toBe(false);
  });
});
