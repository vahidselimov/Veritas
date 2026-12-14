/** 1-based rank of the first relevant id, or null when it is absent. */
export function rankOf(rankedIds: string[], relevantId: string): number | null {
  const index = rankedIds.indexOf(relevantId);
  return index === -1 ? null : index + 1;
}

/** Share of questions whose relevant passage appears in the first k results. */
export function recallAt(ranks: Array<number | null>, k: number): number {
  return ranks.filter((r) => r !== null && r <= k).length / ranks.length;
}

/** Mean reciprocal rank over the first k results; a miss counts as 0. */
export function meanReciprocalRank(ranks: Array<number | null>, k = 10): number {
  return ranks.reduce<number>((sum, r) => sum + (r !== null && r <= k ? 1 / r : 0), 0) / ranks.length;
}

/** Nearest-rank percentile, p in 0..100. */
export function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}
