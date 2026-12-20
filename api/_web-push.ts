// Shared Web Push (VAPID) configuration + send helper.
//
// GRACEFUL UNCONFIGURED: the VAPID keys and the WEB_PUSH_CONTACT are OWNER ACTIONS that may not
// exist yet (see docs/setup-push-alerts.md). Every surface must detect the unconfigured state and
// degrade to today's in-tab behaviour, never error. isPushConfigured() is that single detector.

import webpush from 'web-push';
import { endpointHostForLog, isAllowedPushEndpoint } from './_push-endpoint.js';

export function getVapidPublicKey(): string {
  return process.env.WEB_PUSH_VAPID_PUBLIC_KEY || '';
}

/** True only when all three VAPID env vars are present. The public key is public by design. */
export function isPushConfigured(): boolean {
  return Boolean(
    process.env.WEB_PUSH_VAPID_PUBLIC_KEY &&
      process.env.WEB_PUSH_VAPID_PRIVATE_KEY &&
      process.env.WEB_PUSH_CONTACT
  );
}

let vapidReady = false;

/** Configure web-push's VAPID details once. Returns false when unconfigured. */
export function ensureVapidConfigured(): boolean {
  if (!isPushConfigured()) return false;
  if (!vapidReady) {
    const contact = process.env.WEB_PUSH_CONTACT!;
    // web-push requires the subject to be a mailto: or https: URL.
    const subject = /^(mailto:|https:)/i.test(contact) ? contact : `mailto:${contact}`;
    webpush.setVapidDetails(
      subject,
      process.env.WEB_PUSH_VAPID_PUBLIC_KEY!,
      process.env.WEB_PUSH_VAPID_PRIVATE_KEY!
    );
    vapidReady = true;
  }
  return true;
}

/**
 * The most one send may take, so one push service that takes the connection and never answers
 * cannot use up the cron run's time (sends are made one after another). Passed to web-push as its
 * own `timeout` option (milliseconds; web-push 3.6 destroys the request when the socket has been
 * idle this long), and also kept as a cap on the whole send, since a socket timeout is not a limit
 * on an answer that keeps trickling in. A send that runs out of time is reported as no answer
 * (stage 'network'): a passing failure, retried on a later run.
 */
export const PUSH_SEND_TIMEOUT_MS = 10_000;

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushSendResult {
  ok: boolean;
  /** HTTP status from the push service (0 on transport error). 404/410 mean the sub is dead. */
  statusCode: number;
  gone: boolean;
  /**
   * Where a failed send stopped: 'endpoint' (not a known push service, never contacted), 'message'
   * (the message could not be built for the stored keys, never sent), 'network' (no answer: a
   * network error or timeout) or 'response' (the push service answered with an error status).
   * src/lib/push-failure.js sorts a failure by it. Absent on success.
   */
  stage?: 'endpoint' | 'message' | 'network' | 'response';
}

/**
 * Send one push. Never throws — returns a structured result the caller sorts with
 * src/lib/push-failure.js (gone, cannot-work, passing). Assumes ensureVapidConfigured() already
 * returned true.
 *
 * An endpoint that is not on a known push service (api/_push-endpoint.ts) is never contacted: a
 * row stored before that allowlist existed must not make the cron POST to an arbitrary URL. It is
 * reported as a failed send (stage 'endpoint'), and this check never deletes a row on its own.
 *
 * The message is built first, on its own: keys that cannot be encrypted to fail there, before any
 * request, which is how such a failure is told apart from a network error. web-push builds it again
 * inside sendNotification; the cost is one more key agreement per send.
 */
export async function sendPush(target: PushTarget, payload: object, ttlSeconds = 3600): Promise<PushSendResult> {
  if (!isAllowedPushEndpoint(target?.endpoint)) {
    console.warn(`sendPush: skipped an endpoint that is not a known push service (host: ${endpointHostForLog(target?.endpoint)})`);
    return { ok: false, statusCode: 0, gone: false, stage: 'endpoint' };
  }
  const subscription = { endpoint: target.endpoint, keys: target.keys };
  const body = JSON.stringify(payload);
  const options = { TTL: ttlSeconds, timeout: PUSH_SEND_TIMEOUT_MS };
  try {
    webpush.generateRequestDetails(subscription, body, options);
  } catch {
    return { ok: false, statusCode: 0, gone: false, stage: 'message' };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const outOfTime = new Promise<PushSendResult>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, statusCode: 0, gone: false, stage: 'network' }), PUSH_SEND_TIMEOUT_MS);
  });
  const send = (async (): Promise<PushSendResult> => {
    try {
      const res = await webpush.sendNotification(subscription, body, options);
      return { ok: true, statusCode: res.statusCode || 201, gone: false };
    } catch (e: any) {
      const statusCode = Number(e?.statusCode) || 0;
      return { ok: false, statusCode, gone: statusCode === 404 || statusCode === 410, stage: statusCode ? 'response' : 'network' };
    }
  })();
  try {
    return await Promise.race([send, outOfTime]);
  } finally {
    clearTimeout(timer);
  }
}
