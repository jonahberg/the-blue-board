// api/_claude-client.ts: the one place the Claude API client is built. These tests use the real SDK
// (nothing here sends a request) so they see what the client would actually do with the environment.
import { afterEach, describe, expect, it } from 'vitest';

import { CLAUDE_API_BASE_URL, claudeApiKey, newClaudeClient } from '../api/_claude-client.js';

const NAMES = ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN'];
const saved = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
afterEach(() => {
  for (const name of NAMES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

describe('claudeApiKey', () => {
  it('is the key with surrounding whitespace removed', () => {
    process.env.ANTHROPIC_API_KEY = '  test-key\n';
    expect(claudeApiKey()).toBe('test-key');
  });

  it("is '' when the key is unset, empty or only whitespace", () => {
    delete process.env.ANTHROPIC_API_KEY;
    expect(claudeApiKey()).toBe('');
    for (const blank of ['', ' ', '\n', ' \t \n']) {
      process.env.ANTHROPIC_API_KEY = blank;
      expect(claudeApiKey(), JSON.stringify(blank)).toBe('');
    }
  });
});

describe('newClaudeClient', () => {
  it('always talks to the Claude API host, whatever ANTHROPIC_BASE_URL says', () => {
    process.env.ANTHROPIC_API_KEY = 'test-key';
    process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:9';
    const client = newClaudeClient();
    expect(CLAUDE_API_BASE_URL).toBe('https://api.anthropic.com');
    expect(client.baseURL).toBe('https://api.anthropic.com');
  });

  it('signs in with the trimmed key alone: no Bearer token even when ANTHROPIC_AUTH_TOKEN is set', () => {
    process.env.ANTHROPIC_API_KEY = ' test-key \n';
    process.env.ANTHROPIC_AUTH_TOKEN = 'stray-token';
    const client = newClaudeClient();
    expect(client.apiKey).toBe('test-key');
    expect(client.authToken).toBeNull();
  });

  it("keeps the SDK's default retries unless told otherwise", () => {
    process.env.ANTHROPIC_API_KEY = 'test-key';
    expect(newClaudeClient().maxRetries).toBe(2);
    expect(newClaudeClient({ maxRetries: 0 }).maxRetries).toBe(0);
  });
});
