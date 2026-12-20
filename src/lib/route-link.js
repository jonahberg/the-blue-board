// Comparison covers a nonstop in either direction when at least one end has
// a United hub board. Never carry unrelated query or flight details into the link.
import { HUB_TZ } from './hubTz.js';

const code = (value) => typeof value === 'string' ? value.trim().toUpperCase() : '';

export function routeLink(origin, destination) {
  const from = code(origin);
  const to = code(destination);
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || from === to) return null;
  if (!Object.hasOwn(HUB_TZ, from) && !Object.hasOwn(HUB_TZ, to)) return null;
  return { from, to, href: `/routes?from=${from}&to=${to}` };
}
