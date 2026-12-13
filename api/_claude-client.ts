// The one place the Claude API client is built, shared by the brief (api/_brief-model.ts) and the
// delay explanation (api/delay-explain.ts) so the two cannot drift apart in how they sign in.

import Anthropic from '@anthropic-ai/sdk';

/**
 * The Claude API's host, always passed explicitly. Left to its default the SDK reads
 * ANTHROPIC_BASE_URL from the environment, and the key would follow it to whatever host that names.
 */
export const CLAUDE_API_BASE_URL = 'https://api.anthropic.com';

/** ANTHROPIC_API_KEY with surrounding whitespace removed; '' when it is unset or blank. */
export function claudeApiKey(): string {
  return String(process.env.ANTHROPIC_API_KEY ?? '').trim();
}

/**
 * A client for the Claude API: the one x-api-key credential and the fixed host. authToken: null
 * keeps the SDK from also sending a Bearer header if ANTHROPIC_AUTH_TOKEN is ever set in the
 * environment: one credential, one header. Callers check claudeApiKey() first.
 * @param options.maxRetries  the SDK's own retries; left out, the SDK's default (2) applies
 */
export function newClaudeClient(options: { maxRetries?: number } = {}): Anthropic {
  return new Anthropic({
    apiKey: claudeApiKey(),
    authToken: null,
    baseURL: CLAUDE_API_BASE_URL,
    ...(options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries }),
  });
}
