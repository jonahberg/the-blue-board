// Counted nouns (phone QA, Oct 3 2026: a page read "1 TRACKED PROJECTS").
import { describe, expect, it } from 'vitest';

import { countLabel, plural } from '../src/lib/plural.js';

describe('plural', () => {
  it('is singular at exactly one and plural otherwise, zero included', () => {
    expect(plural(1, 'project')).toBe('project');
    expect(plural(0, 'project')).toBe('projects');
    expect(plural(2, 'project')).toBe('projects');
    expect(plural('1', 'project')).toBe('project');
  });

  it('takes an irregular plural', () => {
    expect(plural(2, 'facility', 'facilities')).toBe('facilities');
    expect(plural(1, 'facility', 'facilities')).toBe('facility');
  });
});

describe('countLabel', () => {
  it('counts', () => {
    expect(countLabel(1, 'tracked project')).toBe('1 tracked project');
    expect(countLabel(4, 'tracked project')).toBe('4 tracked projects');
  });
});
