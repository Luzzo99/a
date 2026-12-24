import type { MemoryRecord } from './store';

export interface RankedMemory {
  memory: MemoryRecord;
  score: number;
}

/** Usual constant of reciprocal rank fusion: softens the gap between the first positions. */
const RRF_K = 60;
const RECENCY_DAYS = 90;
const DAY_MS = 86_400_000;

/**
 * Merges semantic and full-text results. Reciprocal rank fusion compares positions instead of raw
 * scores, which live on different scales; importance and freshness then break near ties.
 */
export function rankMemories(input: {
  byVector: readonly { memory: MemoryRecord; similarity: number }[];
  byText: readonly MemoryRecord[];
  minSimilarity: number;
  now: Date;
  limit: number;
}): RankedMemory[] {
  const candidates = new Map<string, { memory: MemoryRecord; relevance: number }>();
  const add = (memory: MemoryRecord, rank: number) => {
    const entry = candidates.get(memory.id) ?? { memory, relevance: 0 };
    entry.relevance += 1 / (RRF_K + rank + 1);
    candidates.set(memory.id, entry);
  };
  input.byText.forEach((memory, rank) => add(memory, rank));
  input.byVector.forEach(({ memory, similarity }, rank) => {
    if (similarity >= input.minSimilarity) add(memory, rank);
  });

  const best = 2 / (RRF_K + 1);
  return [...candidates.values()]
    .map(({ memory, relevance }) => {
      const ageDays = Math.max(0, input.now.getTime() - memory.updatedAt.getTime()) / DAY_MS;
      const recency = Math.exp(-ageDays / RECENCY_DAYS);
      const score = (relevance / best) * (0.7 + 0.2 * memory.importance + 0.1 * recency);
      return { memory, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, input.limit);
}
