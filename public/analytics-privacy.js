// Load before Vercel's deferred script, including its automatic first page view.
// Preserve published guide paths but never send a lookup or a trip in the URL.
(() => {
  if (typeof window.va !== 'function') {
    window.va = function () {
      (window.vaq = window.vaq || []).push(arguments);
    };
  }
  window.va('beforeSend', (event) => {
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
