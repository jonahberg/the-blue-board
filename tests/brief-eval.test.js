// The offline modes of the brief eval harness (scripts/brief-eval.mjs): --requests prints exactly
// the request production would send, one JSON line per fixture and nothing else, and neither it nor
// --check calls the model even with ANTHROPIC_API_KEY in the environment. Each test spawns the
// script, so each has its own 30-second timeout.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { buildBriefFacts } from '../src/lib/brief-facts.js';
import { BRIEF_OUTPUT_SCHEMA, BRIEF_SYSTEM_PROMPT, buildBriefUserMessage } from '../src/lib/brief-prompt.js';
import { radioFactsFromStatus } from '../src/lib/brief-radio.js';

const ROOT = resolve(__dirname, '..');
const DIR = resolve(ROOT, 'tests', 'fixtures', 'brief');
const FIXTURES = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(resolve(DIR, f), 'utf8')));
// A key that would make the default mode call the Claude API: the offline modes must ignore it. The
// SDK reads ANTHROPIC_BASE_URL by default, so a stray call would hit a dead port, not the API. The
// old gateway settings are removed so nothing can rely on them.
const env = { ...process.env, ANTHROPIC_API_KEY: 'offline-test-key', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' };
delete env.AI_GATEWAY_API_KEY;
delete env.AI_GATEWAY_BASE_URL;
delete env.ANTHROPIC_AUTH_TOKEN;
const run = (...args) => execFileSync(process.execPath, [resolve(ROOT, 'scripts', 'brief-eval.mjs'), ...args], { cwd: ROOT, env, encoding: 'utf8', timeout: 30_000 });

describe('brief-eval --requests', () => {
  it('prints one {fixture, system, user, schema} line per fixture, exactly as production builds it', () => {
    const lines = run('--requests').trim().split('\n');
    expect(lines).toHaveLength(FIXTURES.length);
    lines.forEach((line, i) => {
      const fx = FIXTURES[i];
      const nowMs = Date.parse(fx.nowIso);
      const radio = Object.entries(fx.radio || {}).flatMap(([hub, s]) => radioFactsFromStatus(hub, s, { nowMs }));
      const { facts } = buildBriefFacts({ ...fx.sources, extraFacts: radio }, { nowMs });
      const req = JSON.parse(line);
      expect(Object.keys(req)).toEqual(['fixture', 'system', 'user', 'schema']);
      expect(req.fixture).toBe(fx.name);
      expect(req.system).toBe(BRIEF_SYSTEM_PROMPT);
      expect(req.user).toBe(buildBriefUserMessage(facts, nowMs));
      expect(req.schema).toEqual(BRIEF_OUTPUT_SCHEMA);
    });
  }, 30_000);
});

describe('brief-eval default mode', () => {
  const NO_CALLS = /^Ops brief eval: 1 fixture\(s\)\. No model calls \(ANTHROPIC_API_KEY unset or --templates\): template briefs only\./;

  it('--templates makes no call even with ANTHROPIC_API_KEY set, and says which key decides', () => {
    const out = run('--templates', 'calm-afternoon');
    expect(out).toMatch(NO_CALLS);
    expect(out).not.toMatch(/gateway/i);
  }, 30_000);

  it('the old gateway key alone no longer turns model calls on', () => {
    // Pointed at the dead port too, so even a script that still read it could not reach anything.
    const oldEnv = { ...env, AI_GATEWAY_API_KEY: 'offline-test-key', AI_GATEWAY_BASE_URL: 'http://127.0.0.1:9' };
    delete oldEnv.ANTHROPIC_API_KEY;
    // Run from an empty folder: Bun loads env files from the working directory, and a checkout's
    // own env file may hold ANTHROPIC_API_KEY. The script finds its fixtures from its own path.
    const cwd = mkdtempSync(join(tmpdir(), 'brief-eval-noenv-'));
    const out = execFileSync(process.execPath, [resolve(ROOT, 'scripts', 'brief-eval.mjs'), 'calm-afternoon'], { cwd, env: oldEnv, encoding: 'utf8', timeout: 30_000 });
    expect(out).toMatch(NO_CALLS);
  }, 30_000);
});

describe('brief-eval --check', () => {
  it('runs a saved response through the read + verify path and prints the published brief', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'brief-eval-')), 'response.json');
    writeFileSync(file, JSON.stringify({
      headline: 'Low clouds are holding flights into San Francisco.',
      tone: 'disrupted',
      items: [
        { text: 'A ground delay program is holding flights into San Francisco until 12:59 PM PT; delays average 62 minutes.', fact_ids: ['faa.active.SFO.gdp'] },
        { text: "Chicago O'Hare is lowest at 88%.", fact_ids: ['otp.floor'] },
      ],
      traveler_note: { text: 'Flying to San Francisco? Check your flight before you leave.', fact_ids: ['faa.active.SFO.gdp'] },
    }));
    const out = JSON.parse(run('--check', 'sfo-gdp-morning', file, '--json'));
    expect(out.fixture).toBe('sfo-gdp-morning');
    expect(out.final).toEqual(expect.objectContaining({ source: 'model', templateReason: null }));
    // One hub's delay program: calm since Nov 22 2026 (it was a watch); the headline names the hub.
    expect(out.final.brief.tone).toBe('calm');
    expect(out.report.headline.status).toBe('kept');
    expect(out.report.dropped).toEqual([expect.objectContaining({ index: 1, reasons: ["uncited_airport:Chicago O'Hare", 'number_not_in_facts:88%'] })]);
    expect(out.report.travelerNote.status).toBe('kept');
  }, 30_000);
});
