import { count } from '../src/lib/traffic-observation.js';

type Paid = 'fr24-flight' | 'live-position' | 'aircraft-history' | 'flight-times' | 'schedule';

// Only recent summary-light and live-full. Tariff estimate, never a bill.
// https://fr24api.flightradar24.com/docs/credit-overview/
export function measured(route: Paid, status: number, data?: any) {
  const success = status >= 200 && status < 300;
  const credits = success && Array.isArray(data?.data)
    ? Math.max(1, data.data.length * (route === 'live-position' ? 8 : 2)) : 0;
  count(route, 'upstream', success ? 'ok' : status === 429 ? 'throttle' : status === 402 ? 'quota'
    : status === 0 ? 'unavailable' : 'error', '', credits);
  return credits;
}

const pending = new Map<string, Promise<unknown>>();

// Only after validation, guard and rate limits. Never share a response object,
// a user-specific refusal or an address allowance. Drop settled jobs, including
// rejections. An enforced per-client cap takes priority over consolidation.
export async function sharePaid<T extends { credits: number }>(route: Paid, key: string, work: () => Promise<T>): Promise<T> {
  if (process.env.BOARD_SHARE_PAID === 'off' || process.env.FR24_SUMMARY_LIMIT_MODE?.trim().toLowerCase() === 'enforce') return work();
  const id = route + ':' + key;
  const existing = pending.get(id) as Promise<T> | undefined;
  if (existing) {
    const value = await existing;
    count(route, 'shared', 'joined', '', value.credits);
    return value;
  }
  if (pending.size >= 256) return work();
  const task = work();
  pending.set(id, task);
  try { return await task; } finally { pending.delete(id); }
}
