/**
 * Six-sided fair random dice generator using Web Crypto when available.
 * Pure ESM module shared between browsers and Supabase Edge Functions.
 */

const UINT32_RANGE = 0x100000000;
const MAX_UNBIASED_UINT32 = Math.floor(UINT32_RANGE / 6) * 6;

/**
 * Roll a fair six-sided die returning an integer in [1, 6].
 * Accepts an optional RNG callback returning a float in [0, 1) for deterministic tests.
 * @param {(() => number)=} rng
 * @returns {number}
 */
export function rollSixSidedDie(rng) {
  if (typeof rng === 'function') {
    const val = Math.floor(rng() * 6) + 1;
    return Math.min(6, Math.max(1, val));
  }

  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    while (true) {
      globalThis.crypto.getRandomValues(buf);
      if (buf[0] < MAX_UNBIASED_UINT32) {
        return (buf[0] % 6) + 1;
      }
    }
  }

  return Math.floor(Math.random() * 6) + 1;
}
