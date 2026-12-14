// The shared weather copy: one saved observation per hub airport (the nine in src/lib/metar-shared.js
// METAR_SHARED_COPY_STATIONS, and no other airport) in Vercel's Runtime Cache, which every instance
// of every function in the project's region reads and writes. api/metar.ts answers hubs from it and
// saves hub answers to it; api/cron/refresh-metar.ts saves the hubs to it every run. Every decision
// that needs no cache (does an airport keep a copy, is a copy usable, is it recent) is in
// src/lib/metar-shared.js.
//
// Each entry is keyed by the four-character id under the `metar` namespace and holds only
// `{ rec, savedAt }`: the normalized record from the weather service and when it was saved. Nothing
// about the visitor or the request is stored. Outside Vercel, getCache() hands back an in-memory
// cache, so local runs keep working.

import { getCache } from '@vercel/functions';
import { withinBudget } from './_bounded.js';
import { keepsSharedCopy, usableSharedCopy } from '../src/lib/metar-shared.js';

/** One saved observation. */
export type MetarSharedCopy = { rec: any; savedAt: number };

/** The part of the Runtime Cache this code uses (tests hand in a fake). */
export interface MetarSharedStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, options?: { ttl?: number; name?: string }): Promise<void>;
}

const NAMESPACE = 'metar';
const WARN = 'METAR shared copy:';

// Tests only: undefined = the Runtime Cache; null = no shared store; an object = that store.
let storeForTests: MetarSharedStore | null | undefined;

/** Test helper: undefined restores the Runtime Cache, null leaves no shared store, or a fake. */
export function __useMetarSharedStoreForTests(store: MetarSharedStore | null | undefined): void {
  storeForTests = store;
}

function reasonOf(e: any): string {
  return String(e?.message ?? e).slice(0, 200);
}

/** The shared store, or null (one warning line) when there is none. Never throws. */
export function openMetarSharedStore(): MetarSharedStore | null {
  if (storeForTests !== undefined) return storeForTests;
  try {
    // The key is the airport's own four-character id (A-Z, 0-9), kept as it is: the package's
    // default 32-bit hash makes some ids share one entry. The package uses the key only as a
    // string (a map key in memory, a path segment on the remote cache).
    return getCache({ namespace: NAMESPACE, keyHashFunction: (key) => key });
  } catch (e: any) {
    console.warn(`${WARN} no cache (${reasonOf(e)}); asking the weather service for every airport`);
    return null;
  }
}

const TIMED_OUT = Symbol('timed out');

/**
 * Read every id's copy at once, under ONE time limit for the whole read. Returns the usable copies
 * by id (an id with no usable copy is absent), or null when there is no store, or the read threw or
 * ran out of time (one warning line): the caller then asks the weather service for everything.
 * Never throws.
 */
export async function readMetarSharedCopies(
  store: MetarSharedStore | null,
  ids: string[],
  timeoutMs: number,
): Promise<Map<string, MetarSharedCopy> | null> {
  if (!store) return null;
  try {
    const read = Promise.all(ids.map(async (id) => store.get(id)));
    const values = await withinBudget<unknown[] | typeof TIMED_OUT>(read, timeoutMs, TIMED_OUT);
    if (values === TIMED_OUT) {
      console.warn(`${WARN} read took over ${timeoutMs} ms; asking the weather service for every airport`);
      return null;
    }
    const copies = new Map<string, MetarSharedCopy>();
    ids.forEach((id, i) => {
      const copy = usableSharedCopy(values[i], id);
      if (copy) copies.set(id, copy);
    });
    return copies;
  } catch (e: any) {
    console.warn(`${WARN} read failed (${reasonOf(e)}); asking the weather service for every airport`);
    return null;
  }
}

/** The longest anyone waits on a batch of saves (the handler's waitUntil, the job's await). */
export const METAR_SHARED_SAVE_BUDGET_MS = 2_000;

/**
 * Save each fresh answer for an airport that keeps a shared copy (the nine hubs; any other answer
 * is not saved) as `{ rec, savedAt }`, kept `ttlSeconds`. The returned promise settles when every
 * write has, or after METAR_SHARED_SAVE_BUDGET_MS, whichever is first, and never rejects: a failed
 * or unfinished batch is one warning line.
 */
export function saveMetarSharedCopies(
  store: MetarSharedStore | null,
  answers: Array<{ id: string; rec: any }>,
  savedAt: number,
  ttlSeconds: number,
): Promise<void> {
  const kept = answers.filter(({ id }) => keepsSharedCopy(id));
  if (!store || kept.length === 0) return Promise.resolve();
  const writes = kept.map(async ({ id, rec }) => store.set(id, { rec, savedAt }, { ttl: ttlSeconds, name: `metar ${id}` }));
  const done = Promise.allSettled(writes).then((results) => {
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed.length) {
      console.warn(`${WARN} ${failed.length} of ${kept.length} saves failed (${reasonOf(failed[0].reason)})`);
    }
  });
  return withinBudget(done, METAR_SHARED_SAVE_BUDGET_MS, undefined, () => {
    console.warn(`${WARN} saves still running after ${METAR_SHARED_SAVE_BUDGET_MS} ms; no longer waiting`);
  }).catch(() => undefined);
}
