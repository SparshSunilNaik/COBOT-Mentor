import { describe, expect, it } from 'vitest';
import { hashPassword, needsRehash, PBKDF2_ITERATIONS, verifyPassword } from '../../src/server/security/password';

describe('password hashing', () => {
  it('hashes with a random salt and verifies', async () => {
    const a = await hashPassword('correct horse battery staple');
    const b = await hashPassword('correct horse battery staple');
    expect(a).not.toBe(b);
    expect(a.startsWith(`pbkdf2-sha256$${PBKDF2_ITERATIONS}$`)).toBe(true);
    expect(await verifyPassword('correct horse battery staple', a)).toBe(true);
    expect(await verifyPassword('correct horse battery stapl', a)).toBe(false);
  });

  it('rejects malformed or weakened hashes', async () => {
    expect(await verifyPassword('x', 'plain-text')).toBe(false);
    const weak = (await hashPassword('pw-value-123456')).replace(`$${PBKDF2_ITERATIONS}$`, '$1000$');
    expect(await verifyPassword('pw-value-123456', weak)).toBe(false);
  });

  it('flags hashes for rehash when the cost changes', async () => {
    expect(needsRehash(await hashPassword('pw-value-123456', 50_000))).toBe(true);
    expect(needsRehash(await hashPassword('pw-value-123456'))).toBe(false);
  });
});
