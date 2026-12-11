import { describe, it, expect } from 'vitest';
import { displayScheduleStatus, humanizeStatusText, looksRawStatusText } from '../src/lib/status-display.js';

describe('displayScheduleStatus', () => {
  it('renders key unknown as "Scheduled" with an as-of stamp flag', () => {
    const d = displayScheduleStatus({ text: 'Unknown', cls: 'unknown', key: 'unknown' });
    expect(d.text).toBe('Scheduled');
    expect(d.cls).toBe('scheduled');
    expect(d.asOf).toBe(true);
  });

  it('gives canceled_uncertain its proper Likely Canceled label + warn class', () => {
    const d = displayScheduleStatus({ text: 'Likely Canceled', label: 'Likely Canceled', cls: 'warn', key: 'canceled_uncertain' });
    // CanceledUncertain is "No update", never a cancellation (src/lib/cancellation.js). A stored one reads the same.
    expect(d.text).toBe('No update');
    expect(d.cls).toBe('scheduled');
  });

  it('defends canceled_uncertain when the label/cls fields are missing (old cached payload)', () => {
    const d = displayScheduleStatus({ text: 'canceleduncertain', key: 'canceled_uncertain' });
    // CanceledUncertain is "No update", never a cancellation (src/lib/cancellation.js).
    expect(d.text).toBe('No update');
    expect(d.cls).toBe('scheduled');
  });

  it('flags presumed departures (from presumed OR legacy inferred)', () => {
    expect(displayScheduleStatus({ text: 'Departed', cls: 'departed', key: 'departed', presumed: true }).presumed).toBe(true);
    expect(displayScheduleStatus({ text: 'Departed', cls: 'departed', key: 'departed', inferred: true }).presumed).toBe(true);
    expect(displayScheduleStatus({ text: 'Departed', cls: 'departed', key: 'departed' }).presumed).toBe(false);
  });

  it('title-cases raw provider strings that leak through', () => {
    const d = displayScheduleStatus({ text: 'gate_hold', cls: 'delayed', key: 'delayed' });
    expect(d.text).toBe('Gate Hold');
  });

  it('leaves normal display text untouched', () => {
    const d = displayScheduleStatus({ text: 'En Route', cls: 'enroute', key: 'enroute' });
    expect(d.text).toBe('En Route');
  });

  it('degrades a null/absent classification to Scheduled + as-of', () => {
    const d = displayScheduleStatus(null);
    expect(d.text).toBe('Scheduled');
    expect(d.asOf).toBe(true);
  });

  it('passes the live flag through (Phase 2)', () => {
    const disp = displayScheduleStatus({ text: 'Departed', cls: 'departed', key: 'departed', live: true });
    expect(disp.live).toBe(true);
  });

  it('degrades a keyed status with empty text to Scheduled, preserving presumed + as-of', () => {
    // An old cached payload can carry a real key ('departed') but no text/label.
    // This must render "Scheduled" with the as-of stamp while still preserving the
    // presumed flag — not silently drop to a bare, unmarked label.
    const d = displayScheduleStatus({ key: 'departed', cls: 'departed', text: '', presumed: true });
    expect(d.text).toBe('Scheduled');
    expect(d.cls).toBe('departed');
    expect(d.asOf).toBe(true);
    expect(d.presumed).toBe(true);
  });

  it('preserves the live flag on a keyed, empty-text degradation', () => {
    const d = displayScheduleStatus({ key: 'departed', text: '', live: true });
    expect(d.text).toBe('Scheduled');
    expect(d.live).toBe(true);
  });
});

describe('humanizeStatusText', () => {
  it('splits underscores and camelCase and title-cases each word', () => {
    expect(humanizeStatusText('canceled_uncertain')).toBe('Canceled Uncertain');
    expect(humanizeStatusText('enRoute')).toBe('En Route');
    expect(humanizeStatusText('DELAYED')).toBe('Delayed');
  });
});

describe('looksRawStatusText', () => {
  it('flags machine tokens and passes display text', () => {
    expect(looksRawStatusText('canceled_uncertain')).toBe(true);
    expect(looksRawStatusText('gateHold')).toBe(true);
    expect(looksRawStatusText('Likely Canceled')).toBe(false);
    expect(looksRawStatusText('Departed')).toBe(false);
  });
});
