// The origins a browser POST to the site's own forms may come from: the site, and localhost for the
// dev server. Browsers send Origin on every fetch POST, same-origin included, so a request without
// one is not from the site and is refused like a foreign origin. Shared by api/waitlist.ts and
// api/alerts-confirm.ts so the two can never drift apart.
export function isAllowedOrigin(origin: string): boolean {
  return origin === 'https://theblueboard.co' || /^http:\/\/localhost(:\d+)?$/.test(origin);
}
