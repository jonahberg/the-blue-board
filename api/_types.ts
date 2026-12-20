import type { IncomingMessage, ServerResponse } from 'node:http';

// Only the platform's HTTP helpers extend Node's native request and response.
// Vercel provides them at runtime. No build adapter is needed to type the handlers.
export type VercelRequest = IncomingMessage & {
  query: Record<string, string | string[]>;
  cookies: Record<string, string>;
  // Match Vercel's untyped parser boundary. Each handler validates its own payload.
  body: any;
};

export type VercelResponse = ServerResponse & {
  status(code: number): VercelResponse;
  json(payload: unknown): VercelResponse;
  send(body: unknown): VercelResponse;
  redirect(statusOrUrl: number | string, url?: string): VercelResponse;
};

export interface CacheStoreOptions {
  maxSize?: number;
  defaultTTL?: number;
}

export interface CacheEntry<T = unknown> {
  value: T;
  expires: number;
}
