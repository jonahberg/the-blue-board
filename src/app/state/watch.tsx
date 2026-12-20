/**
 * The watch list and its push subscription (inventory §6).
 *
 * `bb_watched_flights` is a compatibility contract: `[{flight, route, status, ts}]`, at most
 * 20 entries, exactly as `src/lib/watch-utils.js` reads and writes it. A returning visitor
 * must find the same list after this rebuild, so the shape is never "modernised" here.
 *
 * The key is also SHARED WITH EVERY OTHER OPEN TAB, which is why no mutation here derives
 * from React state. The shipped dashboard re-read storage at the top of `toggleWatchFlight()`
 * and `checkWatchedFlightChanges()`; a provider that writes back a mount-time snapshot would
 * delete whatever another tab added in between. So every mutation is a read-modify-write
 * against the latest stored value, and a `storage` event from another tab re-reads the list.
 *
 * Push is best-effort by design and never throws: `/api/push-subscribe` reports whether the
 * server has VAPID keys at all, and a browser without a service worker, PushManager or
 * granted permission simply keeps the in-page banner instead.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { planConnectionWatch } from '@/lib/connection-watch.js';
import { MAX_WATCHED, applyWatchChanges, readWatched, writeWatched } from '@/lib/watch-utils.js';
import { deleteSettled, owedDelete, owedDeleteOver, readOwedDelete } from '@/lib/push-delete.js';
import { fetchPushConfig, postPushSubscribe } from '../data/api';
import type { PushConnection } from '../data/api';
import { checkedTrip, tripWatches } from './trip-alerts';
import type { WatchedFlight } from '../data/types';
import { STORAGE_KEYS, readString, removeKey, safeLocalStorage, writeString } from './storage';

export type PushState = {
  /** The server has VAPID keys configured. */
  configured: boolean;
  /**
   * `GET /api/push-subscribe` has answered, either way.
   *
   * The watch panel's footnote has FOUR tiers, and "we have not asked the server yet"
   * is a different sentence from "the server says no" (inventory §6). Without this flag
   * a cold panel would claim background alerts are unavailable on this deployment a
   * few hundred milliseconds before learning that they are.
   */
  bootstrapped: boolean;
  permission: NotificationPermission | 'unsupported';
  /**
   * Alerts really will arrive with the tab closed: the server has keys, this browser
   * has the APIs, and the viewer has granted permission.
   */
  backgroundActive: boolean;
  /** True once the viewer has been asked, so the prompt is shown at most once. */
  prompted: boolean;
  /**
   * Ask the browser for permission, and mirror the list to the server if it is granted.
   *
   * Returns what the browser decided, so the caller can confirm out loud. Reading
   * `permission` off the store straight after would race the state update, and a prompt
   * that silently does nothing on "Allow" is the worst outcome of the whole flow.
   */
  enable: () => Promise<NotificationPermission | 'unsupported'>;
  dismissPrompt: () => void;
  trip: {
    available: boolean;
    selected: string | null;
    confirmed: boolean;
    busy: boolean;
    change: (pair: PushConnection | null) => Promise<string | null>;
  };
};

/**
 * One entry of a batched update: the flight, plus whichever fields have moved — the status, the
 * route, the scheduled departure of the leg the entry follows (`dep`, epoch seconds) and the delay
 * band already announced (`delayBucket`). See `evaluateWatchObservation()` in watch-utils.js.
 */
export type WatchChange = { flight: string; status?: string; route?: string; dep?: number; delayBucket?: number };

export type CheckedConnection = {
  inbound: { w: { flight: string }; td: object };
  outbound: { w: { flight: string }; td: object };
};

export type WatchValue = {
  watched: WatchedFlight[];
  /** Adds or removes; returns true when the flight is now watched. */
  toggle: (flight: string, route?: string, status?: string) => boolean;
  /**
   * Adds the flight if it is not watched yet, through the same path as `toggle`'s add (push
   * mirror, first-watch prompt); a flight already on the list is left exactly as it is. `dep`
   * (epoch seconds) pins the entry to one leg. Returns true when it was added. The `?watch=`
   * deep link uses this: it applies on mount, before this tab's render knows the stored list,
   * so it checks storage rather than `isWatched`.
   */
  add: (flight: string, route?: string, status?: string, dep?: number) => boolean;
  /** Save both checked legs in a single write. A message explains a no-op. */
  addConnection: (connection: CheckedConnection) => string | null;
  clearAll: () => void;
  /**
   * Restamp a watched flight's last-seen status, without touching the list order.
   *
   * The Schedule tab's watched-flight diff (inventory §6) compares each board load against
   * the STORED status, so the baseline has to move forward after every comparison — leaving
   * it behind re-announces the same transition on every refresh until the page is closed.
   * A no-op for a flight that is not watched, and for a status that has not changed.
   */
  updateStatus: (flight: string, status: string) => void;
  /**
   * Restamp a WHOLE BOARD's worth of watched flights at once.
   *
   * One read, one reduce, one write, one re-render — which is what a board load is: a
   * single event that happens to have moved several flights. Applying the changes one at
   * a time makes each one a separate save, and the losing ones come back as repeat alerts
   * on the next load. A batch in which nothing actually moved writes nothing at all.
   */
  applyStatusChanges: (changes: WatchChange[]) => void;
  /**
   * Fill in a watch entry's route once it is known.
   *
   * A flight watched from the quick-add box or a deep link has no route at all, and a
   * card learns it from the first `/api/flight-times` answer. The shipped dashboard
   * wrote the entry during render; here the card calls this from an effect instead,
   * because persisting inside a render is how a re-render loop starts.
   */
  updateRoute: (flight: string, route: string) => void;
  isWatched: (flight: string) => boolean;
  /** Set after the FIRST add, so the push prompt can appear 500 ms later exactly once. */
  justAddedFirst: boolean;
  push: PushState;
};

const NULL_STORAGE = { getItem: () => null, setItem: () => {} };

const WatchContext = createContext<WatchValue | null>(null);

export function useWatch(): WatchValue {
  const ctx = useContext(WatchContext);
  if (!ctx) throw new Error('useWatch() outside <WatchProvider>');
  return ctx;
}

/** `urlBase64ToUint8Array` — the VAPID key arrives base64url and PushManager wants bytes. */
function vapidKeyToBytes(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalised = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(normalised);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function readyWorker(ready: Promise<ServiceWorkerRegistration>) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      ready,
      new Promise<null>((resolve) => { timeout = setTimeout(() => resolve(null), 10000); }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

export function WatchProvider({ children }: { children: ReactNode }) {
  const [watched, setWatched] = useState<WatchedFlight[]>([]);
  const [configured, setConfigured] = useState(false);
  const [bootstrapped, setBootstrapped] = useState(false);
  const [vapidKey, setVapidKey] = useState<string | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(
    'unsupported',
  );
  const [tripChoice, setTripChoice] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [tripBusy, setTripBusy] = useState(false);
  const changingTrip = useRef(false);
  const storeTrip = useCallback((raw: string | null) => {
    if (raw) writeString(STORAGE_KEYS.pushConnection, raw);
    else removeKey(STORAGE_KEYS.pushConnection);
    const stored = readString(STORAGE_KEYS.pushConnection);
    setTripChoice(stored);
    setConfirmed(null);
    return stored === raw;
  }, []);
  const [prompted, setPrompted] = useState(true);
  const [justAddedFirst, setJustAddedFirst] = useState(false);
  const watchedRef = useRef<WatchedFlight[]>([]);
  watchedRef.current = watched;

  useEffect(() => {
    setWatched(readWatched(safeLocalStorage() ?? NULL_STORAGE) as WatchedFlight[]);
    setTripChoice(readString(STORAGE_KEYS.pushConnection));
    setPrompted(readString(STORAGE_KEYS.pushPrompted) === '1');
    if (typeof Notification !== 'undefined') setPermission(Notification.permission);
    // `fetchPushConfig()` never rejects — a deployment without VAPID keys reports
    // `{configured:false}` rather than failing, so `bootstrapped` can be set flatly here.
    void fetchPushConfig().then((config) => {
      setConfigured(Boolean(config.configured));
      setVapidKey(config.vapidPublicKey ?? null);
      setBootstrapped(true);
    });
  }, []);

  /**
   * Another tab wrote the list. Re-read it rather than trusting this tab's copy.
   *
   * `event.key === null` is the spec's "this origin's storage was cleared", which has to
   * reconcile too. Same-window writes never fire this event, so it only ever carries news.
   */
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    function onStorage(event: StorageEvent) {
      if (event.key === null || event.key === STORAGE_KEYS.pushConnection) {
        setTripChoice(readString(STORAGE_KEYS.pushConnection));
        setConfirmed(null);
      }
      if (event.key !== null && event.key !== STORAGE_KEYS.watchedFlights) return;
      setWatched(readWatched(safeLocalStorage() ?? NULL_STORAGE) as WatchedFlight[]);
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  /**
   * The list every mutation starts from: whatever is in storage RIGHT NOW, not what this
   * tab last rendered. Falls back to the in-memory list only when storage is unavailable
   * (Safari private mode), where there is no second tab to race and the session copy is
   * the only list there is.
   */
  const readLatest = useCallback(
    (storage: Storage | null): WatchedFlight[] =>
      storage ? (readWatched(storage) as WatchedFlight[]) : watchedRef.current,
    [],
  );

  /** Write the list, then publish exactly what was written. */
  const commit = useCallback((storage: Storage | null, list: WatchedFlight[]) => {
    const written = list.slice(0, MAX_WATCHED);
    writeWatched(storage ?? NULL_STORAGE, written);
    watchedRef.current = written;
    setWatched(written);
    return written;
  }, []);

  /** A change made before `/api/push-subscribe` answered, still to be mirrored. */
  const syncPending = useRef(false);

  /** The owed delete is settled for `endpoint`: drop it, unless it has been replaced meanwhile. */
  const settleOwedDelete = useCallback((endpoint: string) => {
    if (readOwedDelete(readString(STORAGE_KEYS.pushDeleteOwed))?.endpoint === endpoint) {
      removeKey(STORAGE_KEYS.pushDeleteOwed);
    }
  }, []);

  /**
   * Mirror the current list to the server. Requires a service worker, PushManager,
   * Notification permission and a configured server; an empty list unsubscribes. Failures
   * are swallowed — a broken push sync must never surface as a dashboard error.
   *
   * Before the server has said whether it has keys, a change cannot be mirrored or skipped
   * honestly: it is remembered and the latest list is mirrored once the answer arrives (the
   * `?watch=` deep link adds a flight on mount, a few hundred ms before that).
   */
  const sendSubscription = useCallback(
    async (list: WatchedFlight[]) => {
      // Forget the selected pair when either watch leaves, including an eviction at the cap.
      const choice = readString(STORAGE_KEYS.pushConnection);
      if (choice && !checkedTrip(choice, list)) {
        if (!list.length) storeTrip(null);
        else if (choice !== 'off') storeTrip('off');
      }
      if (!bootstrapped) {
        syncPending.current = true;
        return;
      }
      if (!configured || !vapidKey) return;
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
      try {
        // A supported browser can still fail to install its worker. Don't hold the opt-in
        // button (and every later removal queued behind it) indefinitely in that case.
        const registration = await readyWorker(navigator.serviceWorker.ready);
        if (!registration) return false;
        const existing = await registration.pushManager.getSubscription();
        if (list.length === 0) {
          if (existing) {
            const endpoint = existing.endpoint;
            // Owed until the server settles it (src/lib/push-delete.js): if this request does not
            // get through, it is sent again on the next visit.
            writeString(STORAGE_KEYS.pushDeleteOwed, owedDelete(endpoint, Date.now()));
            try {
              const answer = await postPushSubscribe({ action: 'unsubscribe', subscription: { endpoint } });
              if (deleteSettled(answer)) settleOwedDelete(endpoint);
            } finally {
              // The browser ends its own subscription at once, whatever the request answered, so
              // no alert reaches a visitor who removed their last flight.
              await existing.unsubscribe();
            }
          }
          return;
        }
        const subscription =
          existing ??
          (await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: vapidKeyToBytes(vapidKey) as BufferSource,
          }));
        const json = subscription.toJSON() as { endpoint?: string; keys?: Record<string, string> };
        // Re-read after the permission and service-worker awaits. Another tab may have
        // withdrawn consent or removed a leg in the meantime.
        const snapshot = () => {
          const latest = readLatest(safeLocalStorage());
          const raw = readString(STORAGE_KEYS.pushConnection);
          const pair = Notification.permission === 'granted' ? checkedTrip(raw, latest) : null;
          return { raw, pair, watches: tripWatches(latest, pair) };
        };
        const post = ({ raw, pair, watches }: ReturnType<typeof snapshot>, reconcile = false) =>
          postPushSubscribe({
            subscription: { endpoint: json.endpoint ?? subscription.endpoint, keys: json.keys ?? {} },
            watches,
            ...(raw || reconcile ? { connections: pair ? [pair] : [] } : {}),
          });
        let sent = snapshot();
        if (!sent.watches.length) return;
        let answer = await post(sent);
        // A conflicting cron write is safe to retry only while the requested state still matches.
        if (answer?.error === 'Subscription changed' && JSON.stringify(sent) === JSON.stringify(snapshot())) {
          answer = await post(sent);
        }
        // Another tab may have finished opting out before our earlier POST reached the
        // server. Repair a successful stale write once, even if the other tab has already
        // removed the "off" marker. Never replay the old pins or loop on another change.
        const current = snapshot();
        const stale = JSON.stringify(sent) !== JSON.stringify(current);
        if (stale) {
          if (!answer?.success) return;
          sent = current;
          answer = await post(sent, true);
          if (JSON.stringify(sent) !== JSON.stringify(snapshot())) return;
        }
        const { raw, pair } = sent;
        if (!answer?.success || (pair && answer.connections !== 1)) {
          setConfirmed(null);
          if (stale && !raw && sent.watches.length) storeTrip('off');
          return false;
        }
        if (pair) {
          setTripChoice(raw);
          setConfirmed(raw);
        } else if (raw || stale) storeTrip(null);
        return true;
      } catch {
        /* push is best-effort */
      }
    },
    [bootstrapped, configured, vapidKey, settleOwedDelete, readLatest, storeTrip],
  );
  // A late subscribe cannot undo a newer removal. Re-read before each queued request.
  const queue = useRef(Promise.resolve());
  const syncSubscription = useCallback((list: WatchedFlight[]) => {
    const task = queue.current.then(() => {
      const storage = safeLocalStorage();
      return sendSubscription(storage ? readLatest(storage) : list);
    });
    queue.current = task.then(() => {}, () => {});
    return task;
  }, [sendSubscription, readLatest]);
  /** The latest `syncSubscription`, so the retry below keeps one identity and runs once per visit. */
  const syncRef = useRef(syncSubscription);
  syncRef.current = syncSubscription;

  /**
   * A delete the server has not settled is sent again each time the site is opened and whenever
   * the tab comes back into view, never on a timer. The retries end, and the stored address is
   * removed, when the server settles it, when a flight is listed again (its own post stores the
   * record; watching a flight clears this in `addTo`), 30 days after the first request, when what
   * is stored cannot be read, or when the browser holds a subscription on that address again.
   */
  const retrying = useRef(false);
  const retryOwedDelete = useCallback(async () => {
    const raw = readString(STORAGE_KEYS.pushDeleteOwed);
    if (raw === null || retrying.current) return;
    const owed = readOwedDelete(raw);
    if (!owed || owedDeleteOver(owed, Date.now()) || readLatest(safeLocalStorage()).length > 0) {
      removeKey(STORAGE_KEYS.pushDeleteOwed);
      return;
    }
    retrying.current = true;
    let sent = false;
    try {
      // The browser still holds a subscription on that address (its own unsubscribe failed, or it
      // was handed the same address again): a late delete could remove a record that address is
      // using now, so the retry is dropped instead. `getRegistration()` settles without a worker.
      const registration = typeof navigator !== 'undefined' ? await navigator.serviceWorker?.getRegistration?.() : undefined;
      const held = await registration?.pushManager?.getSubscription?.();
      if (held?.endpoint === owed.endpoint) {
        removeKey(STORAGE_KEYS.pushDeleteOwed);
        return;
      }
      sent = true;
      const answer = await postPushSubscribe({ action: 'unsubscribe', subscription: { endpoint: owed.endpoint } });
      if (deleteSettled(answer)) settleOwedDelete(owed.endpoint);
    } catch {
      /* still owed: the next visit tries again */
    } finally {
      retrying.current = false;
    }
    // A flight was watched while the delete was on its way. The push service may have handed the
    // new subscription the same address, and the delete may have reached the server after that
    // flight's post, so the list is posted again: the record the visitor wants is stored back.
    if (sent) {
      const list = readLatest(safeLocalStorage());
      if (list.length > 0) await syncRef.current(list);
    }
  }, [readLatest, settleOwedDelete]);

  useEffect(() => {
    void retryOwedDelete();
    if (typeof document === 'undefined') return undefined;
    function onVisible() {
      if (document.visibilityState === 'visible') void retryOwedDelete();
    }
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [retryOwedDelete]);

  useEffect(() => {
    if (!bootstrapped) return;
    function resume() {
      if (typeof Notification !== 'undefined') setPermission(Notification.permission);
      const choice = readString(STORAGE_KEYS.pushConnection);
      if (choice && typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
        if (choice !== 'off') storeTrip('off');
        return;
      }
      if (syncPending.current || choice) {
        syncPending.current = false;
        void syncSubscription(readLatest(safeLocalStorage()));
      }
    }
    resume();
    function onVisible() {
      if (document.visibilityState === 'visible' && !changingTrip.current) resume();
    }
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [bootstrapped, syncSubscription, readLatest, storeTrip]);

  /** The one add path, shared by the eye buttons, links and connection checks. */
  const addTo = useCallback(
    (storage: Storage | null, current: WatchedFlight[], next: WatchedFlight[]) => {
      if (current.length === 0) setJustAddedFirst(true);
      // Watching a flight again ends an owed delete: this post stores the record.
      removeKey(STORAGE_KEYS.pushDeleteOwed);
      void syncSubscription(commit(storage, next));
    },
    [commit, syncSubscription],
  );

  const toggle = useCallback(
    (flight: string, route = '', status = '') => {
      const storage = safeLocalStorage();
      const current = readLatest(storage);
      const existing = current.findIndex((entry) => entry.flight === flight);
      if (existing >= 0) {
        void syncSubscription(commit(storage, current.filter((_, i) => i !== existing)));
        return false;
      }
      addTo(storage, current, [{ flight, route, status, ts: Date.now() }, ...current]);
      return true;
    },
    [addTo, commit, readLatest, syncSubscription],
  );

  const add = useCallback(
    (flight: string, route = '', status = '', dep = 0) => {
      const storage = safeLocalStorage();
      const current = readLatest(storage);
      if (current.some((entry) => entry.flight === flight)) return false;
      addTo(storage, current, [{ flight, route, status, ts: Date.now(), ...(dep > 0 ? { dep } : {}) }, ...current]);
      return true;
    },
    [addTo, readLatest],
  );

  const addConnection = useCallback(
    (conn: CheckedConnection) => {
      const storage = safeLocalStorage();
      const current = readLatest(storage);
      const plan = planConnectionWatch(conn, current);
      if (!plan.next) return plan.message;
      addTo(storage, current, plan.next);
      return null;
    },
    [addTo, readLatest],
  );

  const clearAll = useCallback(() => {
    // The one mutation that does NOT read first: "clear" means clear, whatever another tab
    // has added since.
    commit(safeLocalStorage(), []);
    void syncSubscription([]);
  }, [commit, syncSubscription]);

  const applyStatusChanges = useCallback(
    (changes: WatchChange[]) => {
      if (!changes.length) return;
      const storage = safeLocalStorage();
      const current = readLatest(storage);
      const next = applyWatchChanges(current, changes) as WatchedFlight[];
      // `applyWatchChanges` hands back the SAME array when nothing moved, and most board
      // loads move nothing: no write, no `setWatched`, no re-render of every consumer, and
      // no `storage` event fired at the other tabs.
      if (next === current) return;
      // No `syncSubscription` in this path: the server subscription is keyed on WHICH
      // flights are watched, and that has not changed.
      commit(storage, next);
    },
    [commit, readLatest],
  );

  const updateStatus = useCallback(
    (flight: string, status: string) => applyStatusChanges([{ flight, status }]),
    [applyStatusChanges],
  );

  const updateRoute = useCallback(
    (flight: string, route: string) => applyStatusChanges([{ flight, route }]),
    [applyStatusChanges],
  );

  const isWatched = useCallback(
    (flight: string) => watchedRef.current.some((entry) => entry.flight === flight),
    [],
  );

  const markPrompted = useCallback(() => {
    writeString(STORAGE_KEYS.pushPrompted, '1');
    setPrompted(true);
    setJustAddedFirst(false);
  }, []);

  const requesting = useRef<Promise<NotificationPermission> | null>(null);
  const askPermission = useCallback(async () => {
    markPrompted();
    if (typeof Notification === 'undefined') return 'unsupported' as const;
    // Keep the native prompt inside the initiating gesture, even on Safari. The ordinary
    // watch panel and this card share a single permission request.
    try {
      const result = Notification.permission !== 'default' ? Notification.permission
        : await (requesting.current ??= Notification.requestPermission());
      setPermission(result);
      return result;
    } catch {
      return 'unsupported' as const;
    } finally {
      requesting.current = null;
    }
  }, [markPrompted]);

  const enable = useCallback(async () => {
    const result = await askPermission();
    if (result === 'granted' && !changingTrip.current) await syncSubscription(watchedRef.current);
    return result;
  }, [askPermission, syncSubscription]);

  const changeTrip = useCallback(async (pair: PushConnection | null) => {
    if (changingTrip.current) return null;
    changingTrip.current = true;
    setTripBusy(true);
    try {
      const raw = pair ? JSON.stringify(pair) : 'off';
      if (pair && (await askPermission()) !== 'granted') return 'Notifications weren’t allowed. Alerts stay in this tab.';
      const list = readLatest(safeLocalStorage());
      if (pair && !checkedTrip(raw, list)) return 'Check and watch both flights again before turning on alerts.';
      if (!storeTrip(raw)) return 'Your browser couldn’t save this change.';
      const ok = await syncSubscription(list);
      if (!ok) return 'The server hasn’t confirmed this change. Try again when connected.';
      return null;
    } finally {
      changingTrip.current = false;
      setTripBusy(false);
    }
  }, [askPermission, readLatest, storeTrip, syncSubscription]);

  /**
   * Background push is only REAL when every link in the chain holds: the deployment has
   * keys, the browser has a service worker and a PushManager, and the viewer has said
   * yes. The watch panel promises alerts-with-the-tab-closed off this and nothing else.
   */
  const backgroundActive =
    configured &&
    permission === 'granted' &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof window !== 'undefined' &&
    'PushManager' in window;

  const value = useMemo<WatchValue>(
    () => ({
      watched,
      toggle,
      add,
      addConnection,
      clearAll,
      updateStatus,
      applyStatusChanges,
      updateRoute,
      isWatched,
      justAddedFirst,
      push: {
        configured,
        bootstrapped,
        permission,
        backgroundActive,
        prompted,
        enable,
        dismissPrompt: markPrompted,
        trip: {
          available: !!vapidKey,
          selected: tripChoice,
          confirmed: !!tripChoice && confirmed === tripChoice,
          busy: tripBusy,
          change: changeTrip,
        },
      },
    }),
    [
      watched,
      toggle,
      add,
      addConnection,
      clearAll,
      updateStatus,
      applyStatusChanges,
      updateRoute,
      isWatched,
      justAddedFirst,
      configured,
      bootstrapped,
      permission,
      backgroundActive,
      prompted,
      enable,
      markPrompted,
      changeTrip,
      vapidKey,
      tripChoice,
      confirmed,
      tripBusy,
    ],
  );

  return <WatchContext.Provider value={value}>{children}</WatchContext.Provider>;
}

export { MAX_WATCHED };
