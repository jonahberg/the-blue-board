// @ts-check

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A real calendar day written YYYY-MM-DD ("2026-02-30" and "2026-13-45" are not).
 * @param {unknown} value
 * @returns {value is string}
 */
export function isIsoDay(value) {
  if (typeof value !== 'string' || !ISO_DAY_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
