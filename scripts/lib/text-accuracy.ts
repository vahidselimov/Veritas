/** Share of characters read correctly: 1 minus the edit distance per expected character. Spacing is normalized. */
export function characterAccuracy(expected: string, actual: string): number {
  const a = [...expected.replace(/\s+/g, ' ').trim()];
  const b = [...actual.replace(/\s+/g, ' ').trim()];
  if (a.length === 0) return b.length === 0 ? 1 : 0;
  let row = b.map((_, j) => j + 1);
  row.unshift(0);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return Math.max(0, 1 - row[b.length] / a.length);
}
