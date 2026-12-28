import { count, namedAgent } from '../src/lib/traffic-observation.js';
import { lookupProfile } from '../src/lib/lookup-traffic.js';
import { getClientIp } from './_rate-limit.js';
import type { VercelRequest } from './_types.js';

type Request = Pick<VercelRequest, 'headers'>;
type Route = 'aircraft-history' | 'flight-times' | 'fr24-flight' | 'schedule';

// No timer or remote configuration can promote the policy. A second reviewed
// release must explicitly opt in. Emergency rollback is independent of v1.
export function policyMode() {
  return process.env.BOARD_TRAFFIC_MODE === 'enforce' && process.env.FR24_CRAWLER_GUARD !== 'off'
    ? 'enforce' : 'observe';
}

export function detector() {
  // At most eight transient addresses per route. Never sent to the collector.
  const windows = new Map<Route, Map<string, number>>();
  return (req: Request, route: Route, now = Date.now()) => {
    const h = req.headers || {};
    const ua = String(h['user-agent'] || '').slice(0,512);
    const bot = namedAgent(ua);
    const active = h['x-board-lookup'] === 'interactive' || h['x-board-context'] === 'active';
    const automated = h['x-board-lookup'] === 'automated' || h['x-board-context'] === 'automation';
    const major = /Chrome\/(\d+)/.exec(ua)?.[1];
    const hint = /"Chromium"\s*;\s*v="(\d+)"/i.exec(String(h['sec-ch-ua'] || ''))?.[1];
    const mismatch = !!(major && hint && hint !== major);
    const profile = !!lookupProfile(ua);
    const suspicious = automated || mismatch || profile;
    let rotation = false;
    if (suspicious && !active && !bot) {
      const ip = getClientIp(req);
      const win = windows.get(route) || new Map<string, number>();
      windows.set(route, win);
      for (const [key, at] of win) if (now - at >= 90_000) win.delete(key);
      if (ip !== 'unknown' && !win.has(ip)) {
        rotation = win.size >= 4;
        if (win.size < 8) win.set(ip, now);
      }
    }
    // A browser version, shared NAT, missing gesture or client hint alone is never enough.
    const score = (automated ? 3 : 0) + (mismatch ? 2 : 0) + (rotation ? 2 : 0) + (profile ? 1 : 0);
    const high = score >= 5 && (automated || mismatch);
    const audience = bot || (active ? 'active' : high ? 'suspect' : automated ? 'automation'
      : mismatch ? 'mismatch' : profile ? 'profile' : 'unknown');
    return { audience, score, rotation, candidate: high && !bot && !active && route !== 'schedule' };
  };
}

const assess = detector();
export function observeLookup(req: Request, route: Route, existing: string | null, subject = '', cache = false) {
  try {
    const { audience, candidate, score, rotation } = assess(req, route);
    const apply = candidate && !cache && !existing && policyMode() === 'enforce';
    const signal = cache ? 'cached' : existing ? 'guard-' + existing : apply ? 'restricted'
      : candidate ? 'would-restrict' : score >= 5 ? 'excluded' : rotation ? 'rotation' : 'allowed';
    count(route, audience, signal, ['profile','suspect','automation','mismatch'].includes(audience) ? subject : '');
    return apply;
  } catch { return false; }
}
