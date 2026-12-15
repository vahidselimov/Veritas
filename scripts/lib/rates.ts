export const percent = (part: number, whole: number) => (whole === 0 ? 0 : Number(((100 * part) / whole).toFixed(1)));

/** 95% Wilson score interval in percent: the range the true rate plausibly lies in for a small sample. */
export function wilson(part: number, whole: number): [number, number] {
  if (whole === 0) return [0, 100];
  const z = 1.96;
  const p = part / whole;
  const centre = p + (z * z) / (2 * whole);
  const spread = z * Math.sqrt((p * (1 - p)) / whole + (z * z) / (4 * whole * whole));
  const scale = 100 / (1 + (z * z) / whole);
  const round = (value: number) => Math.abs(Number(value.toFixed(1)));
  return [round((centre - spread) * scale), round((centre + spread) * scale)];
}
