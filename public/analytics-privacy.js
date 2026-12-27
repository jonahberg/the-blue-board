// Load before Vercel's deferred script, including its automatic first page view.
// Preserve published guide paths but never send a lookup or a trip in the URL.
(() => {
  if (typeof window.va !== 'function') {
    window.va = function () {
      (window.vaq = window.vaq || []).push(arguments);
    };
  }
  // Decide once, before initial pageview. A dashboard URL rewrite during
  // a manual QA run must not turn tracking back on for this document.
  const testing = window.navigator?.webdriver === true ||
    /[?&]bb_qa=1(?:&|$)/.test(window.location.search || '');
  // Dashboard navigation can remove the QA query before the island mounts.
  window.bbSkipAnalytics = testing;
  window.va('beforeSend', (event) => {
    if (testing) return null;
    try {
      const url = new URL(event.url);
      if (url.origin !== window.location.origin) return null;
      const path = /^\/flight\//i.test(url.pathname) ? '/flight' : url.pathname;
      return { ...event, url: url.origin + path };
    } catch {
      return null;
    }
  });
})();
