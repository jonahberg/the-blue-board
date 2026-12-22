// One continuous look. Hidden tabs, time offscreen and visits shorter than the
// threshold don't count. No scrolling listeners or polling the feed.
export function observeVisible(element: Element, callback: () => void, delayMs = 1000): () => void {
  const doc = element.ownerDocument;
  if (typeof IntersectionObserver !== 'function') return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let inView = false;
  let observer: IntersectionObserver | undefined;
  let portals: MutationObserver | undefined;

  // IntersectionObserver sees through the flight sheet and search overlay.
  // Radix portals are direct children of body. Ignore covered panels and
  // restart the interval when the overlay closes, even if nothing scrolled.
  function covered() {
    if (element.closest('[aria-hidden="true"], [inert]')) return true;
    if (element.closest('[role="dialog"], [role="alertdialog"]')) return false;
    return Boolean(doc.body.querySelector(':scope > [role="dialog"], :scope > [role="alertdialog"]'));
  }

  function cancel() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }
  function stop() {
    stopped = true;
    cancel();
    observer?.disconnect();
    portals?.disconnect();
    doc.removeEventListener('visibilitychange', update);
  }
  function update() {
    if (stopped) return;
    if (!inView || doc.visibilityState !== 'visible' || covered()) return cancel();
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (stopped || !element.isConnected || !inView || doc.visibilityState !== 'visible' || covered()) return;
      stop();
      callback();
    }, delayMs);
  }

  try {
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        inView = entry.isIntersecting && entry.intersectionRatio >= 0.5 &&
          entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0;
        update();
      }
    }, { threshold: 0.5 });
    if (typeof MutationObserver === 'function') {
      portals = new MutationObserver(update);
      portals.observe(doc.body, { childList: true });
    }
    doc.addEventListener('visibilitychange', update);
    observer.observe(element);
  } catch {
    // An unavailable or blocked observer is missing data. Never fall back to a render.
    stop();
  }
  return stop;
}
