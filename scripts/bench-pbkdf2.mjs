// Measures PBKDF2-SHA256 cost at the production iteration count on this machine.
// Workers Free allows 10 ms CPU per request; this gives a local reference only. Re-measure in production analytics.
import { webcrypto } from 'node:crypto';

const iterations = 100_000;
const salt = webcrypto.getRandomValues(new Uint8Array(16));
const key = await webcrypto.subtle.importKey('raw', new TextEncoder().encode('benchmark-password'), 'PBKDF2', false, ['deriveBits']);
const runs = 10;
const times = [];
for (let i = 0; i < runs + 2; i++) {
  const t = performance.now();
  await webcrypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  if (i >= 2) times.push(performance.now() - t);
}
times.sort((a, b) => a - b);
console.log(`PBKDF2-SHA256 x${iterations}: median ${times[runs >> 1].toFixed(1)} ms, min ${times[0].toFixed(1)} ms (n=${runs})`);
