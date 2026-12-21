import type { Embedder, Embedding } from '../../src/ports/embedder.js';

/**
 * A BASELINE WITHOUT A MODEL
 *
 * Counts the three-letter sequences of a text into a fixed number of buckets. Two
 * texts that share words land close together; two that say the same thing in other
 * words, or in another language, do not. It knows nothing of meaning, which is the
 * point: it is the floor an embedding model must clearly beat to be worth its cost,
 * and it lets the suite run for free and without a network.
 *
 * Never used by the service.
 */
export class HashingEmbedder implements Embedder {
  readonly model = 'baseline/hashed-trigrams';

  constructor(readonly dimensions = 1024) {}

  async embed(text: string): Promise<Embedding> {
    const vector = Array.from({ length: this.dimensions }, () => 0);
    const letters = ` ${text.toLowerCase().replace(/\s+/g, ' ').trim()} `;
    for (let start = 0; start + 3 <= letters.length; start += 1) {
      const bucket = fnv1a(letters.slice(start, start + 3)) % this.dimensions;
      vector[bucket] = (vector[bucket] ?? 0) + 1;
    }
    const length = Math.hypot(...vector);
    return {
      model: this.model,
      vector: length === 0 ? vector : vector.map((value) => value / length),
    };
  }
}

/** FNV-1a, 32 bits: small, fast, and the same on every machine. */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
