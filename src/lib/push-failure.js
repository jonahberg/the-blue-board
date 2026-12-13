// ═══ WHAT A FAILED PUSH MEANS FOR THE SUBSCRIPTION ═══
// api/_web-push.ts sendPush reports what happened; this sorts a failure into one of three kinds,
// and api/cron/watch-alerts.ts acts on the kind:
//
//   gone         HTTP 404 or 410: the push address no longer exists. The row is removed at once.
//   cannot-work  the message cannot reach this subscription and trying again will not change that:
//                it could not be built for the stored keys (stage 'message', before any request),
//                the address is not on the push-service list (stage 'endpoint', never contacted),
//                or the push service refused the message itself (HTTP 400 or 413). The alert is not
//                retried; failed_count goes up by 1 and the row is removed when it reaches 3.
//   passing      everything else: no answer (a network error or timeout), HTTP 429, any 5xx, and
//                HTTP 401 or 403, which refuse the site's own credentials rather than the visitor's
//                subscription. Any other status lands here too. The alert is retried on a later run;
//                failed_count becomes 1 if it was 0 and otherwise stays as it is, and the row is
//                never removed for it. So, for a count this version wrote, one cannot-work answer
//                alone never removes a row: it takes two after a passing failure, and normally
//                three. A row the earlier code left at a count of 2 or more, from failures of any
//                kind, is removed by its first cannot-work answer (api/cron/watch-alerts.ts).
//
// DOM-free; tested in tests/push-failure.test.js.

/**
 * @param {{ok?: boolean, statusCode?: number, stage?: string} | null | undefined} result
 * @returns {'gone' | 'cannot-work' | 'passing' | null}  null for a send that went through.
 */
export function pushFailureKind(result) {
  if (result?.ok) return null;
  if (result?.stage === 'message' || result?.stage === 'endpoint') return 'cannot-work';
  const status = Number(result?.statusCode) || 0;
  if (status === 404 || status === 410) return 'gone';
  if (status === 400 || status === 413) return 'cannot-work';
  return 'passing';
}
