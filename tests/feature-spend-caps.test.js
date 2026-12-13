// The site-wide daily ceiling on model spend (api/_feature-spend.ts). AI_DAILY_USD_CAP is the whole
// site's ceiling for one UTC day; the brief's share (BRIEF_DAILY_USD_CAP, never more than the site's)
// is set aside first and the delay explanation gets what is left. So each feature has its own
// ceiling, the delay explanation can never starve the brief, and together they cannot pass
// AI_DAILY_USD_CAP.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  BRIEF_DAILY_CAP_ENV,
  BRIEF_DEFAULT_DAILY_CAP_USD,
  BRIEF_FEATURE,
  DELAY_EXPLAIN_FEATURE,
  MODEL_DAILY_CAP_ENV,
  MODEL_DEFAULT_DAILY_CAP_USD,
  briefDailyCapUsd,
  delayExplainDailyCapUsd,
  modelDailyCapUsd,
} from '../api/_feature-spend.js';
import * as briefCron from '../api/cron/brief.js';

const clear = () => {
  delete process.env.AI_DAILY_USD_CAP;
  delete process.env.BRIEF_DAILY_USD_CAP;
};
beforeEach(clear);
afterEach(clear);

const caps = () => [modelDailyCapUsd(), briefDailyCapUsd(), delayExplainDailyCapUsd()];

describe('the model spend ceilings', () => {
  it('names its settings and features', () => {
    expect(MODEL_DAILY_CAP_ENV).toBe('AI_DAILY_USD_CAP');
    expect(MODEL_DEFAULT_DAILY_CAP_USD).toBe(5);
    expect(BRIEF_DAILY_CAP_ENV).toBe('BRIEF_DAILY_USD_CAP');
    expect(BRIEF_DEFAULT_DAILY_CAP_USD).toBe(0.5);
    expect(BRIEF_FEATURE).toBe('brief');
    expect(DELAY_EXPLAIN_FEATURE).toBe('delay-explain');
  });

  it('defaults: $5 for the site, $0.50 for the brief, $4.50 for the delay explanation', () => {
    expect(caps()).toEqual([5, 0.5, 4.5]);
  });

  it('a larger site ceiling goes to the delay explanation; the brief keeps its own', () => {
    process.env.AI_DAILY_USD_CAP = '10';
    expect(caps()).toEqual([10, 0.5, 9.5]);
  });

  it('AI_DAILY_USD_CAP=0 stops every model call', () => {
    process.env.AI_DAILY_USD_CAP = '0';
    expect(caps()).toEqual([0, 0, 0]);
  });

  it('BRIEF_DAILY_USD_CAP=0 stops the brief and leaves the whole site ceiling to the delay explanation', () => {
    process.env.BRIEF_DAILY_USD_CAP = '0';
    expect(caps()).toEqual([5, 0, 5]);
  });

  it('the brief never gets more than the site ceiling', () => {
    process.env.BRIEF_DAILY_USD_CAP = '9';
    expect(caps()).toEqual([5, 5, 0]);
  });

  it('garbage values fall back to the defaults', () => {
    for (const garbage of ['abc', '-1', 'NaN', 'Infinity', '  ']) {
      process.env.AI_DAILY_USD_CAP = garbage;
      process.env.BRIEF_DAILY_USD_CAP = garbage;
      expect(caps(), JSON.stringify(garbage)).toEqual([5, 0.5, 4.5]);
    }
  });

  it('the two features together never pass the site ceiling', () => {
    for (const site of ['0', '0.25', '1', '5', '12.5']) {
      for (const brief of ['0', '0.1', '0.5', '3', '50']) {
        process.env.AI_DAILY_USD_CAP = site;
        process.env.BRIEF_DAILY_USD_CAP = brief;
        expect(briefDailyCapUsd() + delayExplainDailyCapUsd(), `${site}/${brief}`).toBeLessThanOrEqual(modelDailyCapUsd() + 1e-9);
        expect(delayExplainDailyCapUsd()).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('api/cron/brief.js still exports the brief’s feature name, default and cap', () => {
    expect(briefCron.BRIEF_FEATURE).toBe('brief');
    expect(briefCron.BRIEF_DEFAULT_DAILY_CAP_USD).toBe(0.5);
    process.env.AI_DAILY_USD_CAP = '0.2';
    expect(briefCron.briefDailyCapUsd()).toBe(0.2);
  });
});
