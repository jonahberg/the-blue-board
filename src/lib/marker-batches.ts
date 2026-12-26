// Bound both the work per task on a slow phone and the DOM added before
// the next layout on a fast desktop. Keep small selections synchronous.
export function drawMarkerBatches<T>(
  rows: T[],
  draw: (row: T, center: number) => void,
  longitude: () => number,
) {
  let cursor = 0;
  let timer: number | undefined;
  function batch() {
    const center = longitude();
    const deadline = performance.now() + 12;
    const end = Math.min(rows.length, cursor + 128);
    while (cursor < end) {
      draw(rows[cursor++], center);
      if (cursor % 8 === 0 && performance.now() >= deadline) break;
    }
    if (cursor < rows.length) timer = window.setTimeout(batch, 0);
  }
  if (rows.length) batch();
  return () => window.clearTimeout(timer);
}
