// The two desktop profiles that requested paid lookups during the Dec 27 bursts.
// An exact match ONLY selects requests for further checks. These are real browsers too.
export function lookupProfile(ua) {
  if (ua === 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36') return '145';
  if (ua === 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36') return '159';
  return null;
}

// A hint for the burst check only. No cookie, identifier, extra round trip or
// interaction requirement. A background poll can still use the ordinary API.
/** @returns {Record<string, string>} */
export function lookupHeaders(browser) {
  const headers = { Accept: 'application/json' };
  if (!lookupProfile(browser?.userAgent)) return headers;
  if (browser.userActivation?.hasBeenActive) return { ...headers, 'X-Board-Lookup': 'interactive' };
  if (browser.webdriver) return { ...headers, 'X-Board-Lookup': 'automated' };
  return headers;
}
