/**
 * Deterministic pseudo-random helpers so the mock data is identical on every
 * reload (same key -> same number), which keeps the demo stable.
 */

/** FNV-1a string hash -> 32-bit unsigned int. */
export function hash(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Number in [0, 1) derived from a string key. */
export function rand(key: string): number {
  // mulberry32 step on the hash for better distribution
  let t = (hash(key) + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function randRange(key: string, min: number, max: number): number {
  return min + rand(key) * (max - min);
}

export function pick<T>(key: string, list: readonly T[]): T {
  return list[Math.floor(rand(key) * list.length)];
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}
