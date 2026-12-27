import { expect, it } from 'vitest';
import { gatePreview } from '../src/lib/flight-preview';

const zone = 'America/Los_Angeles';
const scheduled = '2026-12-26T14:30:00Z';
const estimated = '2026-12-26T15:30:00Z';
const actual = '2026-12-26T16:30:00Z';

it.each([
  [{ scheduled }, 'Sched. arrival', /6:30.*PST/],
  [{ estimated, scheduled }, 'Est. gate arrival', /7:30.*PST/],
  [{ actual, estimated, scheduled }, 'At gate', /8:30.*PST/],
])('prefers the best available gate clock for %o', (gate, kind, time) => {
  const preview = gatePreview({ arrival: { gate } }, zone);
  expect(preview.kind).toBe(kind);
  expect(preview.time).toMatch(time);
});

it('withholds a preview for a runway-only report, disruption, unavailable times or unknown local clock', () => {
  const arrival = { gate: { scheduled } };
  for (const flag of ['cancelled', 'diverted', 'timesUnavailable']) {
    expect(gatePreview({ arrival, [flag]: true }, zone)).toBeNull();
  }
  expect(gatePreview({ arrival: { landing: { actual } } }, zone)).toBeNull();
  expect(gatePreview({ arrival }, 'Unknown/City')).toBeNull();
  expect(gatePreview({ arrival }, undefined)).toBeNull();
});
