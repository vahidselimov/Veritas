export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Intersection over union of two normalized boxes. */
export function iou(a: Box, b: Box): number {
  const shared = overlapArea(a, b);
  const union = a.w * a.h + b.w * b.h - shared;
  return union > 0 ? shared / union : 0;
}

/** Share of the true box that lies inside the found one: does the highlight hide any text? */
export function coverage(truth: Box, found: Box): number {
  const area = truth.w * truth.h;
  return area > 0 ? overlapArea(truth, found) / area : 0;
}
