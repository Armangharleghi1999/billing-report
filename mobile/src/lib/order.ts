// Putting a list in a new order by dragging.

/** Where a row would land if it were dropped now: past the middle of each row it crosses. */
export function landing(heights: number[], from: number, dy: number): number {
  let to = from;
  let left = Math.abs(dy);
  const way = dy > 0 ? 1 : -1;
  for (let i = from + way; i >= 0 && i < heights.length; i += way) {
    if (left < heights[i]! / 2) break;
    left -= heights[i]!;
    to = i;
  }
  return to;
}

export function moved<V>(list: V[], from: number, to: number): V[] {
  const out = [...list];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}
