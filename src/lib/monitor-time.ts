// Foreground display time, not attention. At most four events per monitor
// visit, regardless of how often the feeds poll or the screen is left on.
const milestones = [
  [1, 'visible_1m'], [5, 'visible_5m'], [15, 'visible_15m'], [60, 'visible_60m'],
] as const;

export function observeMonitorTime(doc: Document, emit: (action: typeof milestones[number][1]) => void) {
  let remaining = 60_000;
  let started: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let index = 0;
  function pause() {
    if (started !== undefined) remaining -= performance.now() - started;
    started = undefined;
    clearTimeout(timer);
  }
  function update() {
    if (doc.visibilityState !== 'visible') return pause();
    if (started !== undefined) return;
    started = performance.now();
    timer = setTimeout(() => {
      if (doc.visibilityState !== 'visible') return pause();
      const [minutes, action] = milestones[index++];
      emit(action);
      if (index === milestones.length) return stop();
      started = undefined;
      remaining = (milestones[index][0] - minutes) * 60_000;
      update();
    }, Math.max(0, remaining));
  }
  function stop() {
    pause();
    doc.removeEventListener('visibilitychange', update);
  }
  doc.addEventListener('visibilitychange', update);
  update();
  return stop;
}
