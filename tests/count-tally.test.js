// The count-mode tally (src/lib/count-tally.js): counts what enforce mode would have done
// differently, by kind, and writes them as one log line at most once a minute.
import { describe, expect, it } from 'vitest';

import { createCountTally } from '../src/lib/count-tally.js';

function setup() {
  let t = Date.parse('2026-12-12T18:00:00Z');
  const lines = [];
  const tally = createCountTally('fr24-flight', { now: () => t, log: (line) => lines.push(line) });
  return { tally, lines, advance: (ms) => { t += ms; } };
}

describe('createCountTally', () => {
  it('writes the first case at once, then at most one line a minute with the count per kind', () => {
    const { tally, lines, advance } = setup();
    tally.add('refused a flight number');
    expect(lines).toEqual(['fr24-flight in count mode would have refused a flight number 1 time since 2026-12-12T18:00:00.000Z']);

    advance(10_000); tally.add('refused a flight number');
    advance(10_000); tally.add('refused a flight number');
    advance(10_000); tally.add('refused a registration');
    expect(lines).toHaveLength(1);

    advance(30_000); tally.add('refused a flight number');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('fr24-flight in count mode would have refused a flight number 3 times; refused a registration 1 time since 2026-12-12T18:00:10.000Z');
  });

  it('a thousand cases inside one minute write one line', () => {
    const { tally, lines, advance } = setup();
    for (let i = 0; i < 1000; i++) { tally.add('refused a flight number'); advance(50); }
    expect(lines).toHaveLength(1);
    advance(60_000); tally.add('refused a flight number');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('refused a flight number 1000 times');
  });

  it('a line holds only the function name, the fixed kinds, counts and a time', () => {
    const { tally, lines } = setup();
    tally.add('refused a flight number');
    expect(lines[0]).toMatch(/^fr24-flight in count mode would have refused a flight number 1 time since \d{4}-\d\d-\d\dT[\d:.]+Z$/);
  });
});
