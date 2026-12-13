// Reading a thrown model-call error: shared by the brief (api/_brief-model.ts) and the delay
// explanation (api/delay-explain.ts). No SDK import, so any thrown value can be passed in.
//
// With @anthropic-ai/sdk 0.100 a thrown API error has `.status` (the HTTP status) and `.error`, the
// parsed JSON body: `{ type: 'error', error: { type, message, details? } }`. A network failure or an
// abort has no status. Every helper here takes any value and never throws.

/** The HTTP status the API answered with, or null when there is none (an abort, a dropped connection). */
function httpStatus(e: any): number | null {
  const raw = e?.status;
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 100 && n <= 599 ? n : null;
}

/** The error's message, preferring the API's own (`error.error.message`) over the SDK's. */
function errorMessage(e: any): string {
  return String(e?.error?.error?.message || e?.message || '');
}

/** The Claude API's `error.details.error_code`, when the error body carries one; otherwise null. */
export function modelErrorCode(e: unknown): string | null {
  try {
    const err = e as any;
    const code = err?.error?.error?.details?.error_code ?? err?.error?.details?.error_code ?? err?.errorCode;
    return typeof code === 'string' && code ? code : null;
  } catch {
    return null;
  }
}

/**
 * A 429 with `enforced_spend_limit_reached`: the account's monthly spend limit, not a rate limit.
 * Requests fail until access resumes, so retrying soon does nothing.
 */
export function isSpendLimitError(e: unknown): boolean {
  try {
    return Number((e as any)?.status) === 429 && modelErrorCode(e) === 'enforced_spend_limit_reached';
  } catch {
    return false;
  }
}

/** Credit or billing wording in the error message (the delay explanation's long-standing matcher). */
export function isBillingMessage(e: unknown): boolean {
  try {
    const msg = errorMessage(e).toLowerCase();
    return /credit balance|too low|billing|payment|insufficient|quota|upgrade|plan/.test(msg);
  } catch {
    return false;
  }
}

/**
 * A 400 naming the account's credit balance ("Your credit balance is too low to access the Anthropic
 * API"). The brief's matcher: narrower than isBillingMessage, whose bare words (`plan`, `upgrade`)
 * can also turn up inside an ordinary rejected request, and a brief's fallback reason should send its
 * reader to the right place.
 */
export function isCreditBalanceError(e: unknown): boolean {
  try {
    return Number((e as any)?.status) === 400 && /credit balance/i.test(errorMessage(e));
  } catch {
    return false;
  }
}

/**
 * A 400 saying a spend limit the account owner set (for the organization or one workspace) has
 * been reached: "You have reached your specified API usage limits" / "...specified workspace API
 * usage limits". Like the monthly limit, requests fail until access resumes.
 */
export function isOwnSpendLimitError(e: unknown): boolean {
  try {
    return Number((e as any)?.status) === 400 && /reached your specified (workspace )?api usage limits/i.test(errorMessage(e));
  } catch {
    return false;
  }
}

/**
 * The SDK had no usable credential and refused to build the request ("Could not resolve
 * authentication method"): nothing was sent, so nothing was billed, and trying again fails the same
 * way until the key is fixed.
 */
export function isCredentialMissingError(e: unknown): boolean {
  try {
    const err = e as any;
    return httpStatus(err) === null && /could not resolve authentication method/i.test(String(err?.message || ''));
  } catch {
    return false;
  }
}

/**
 * Whether a failed call may still have been billed. An abort or a timeout may have run; an error with
 * an HTTP status means the API answered (a 4xx is refused before any work, and a 5xx is not booked
 * either); an error with no status (a dropped connection) may have run, unless the SDK never sent
 * the request at all (isCredentialMissingError).
 */
export function mayHaveBeenBilled(e: unknown): boolean {
  try {
    const err = e as any;
    if (isCredentialMissingError(err)) return false;
    if (err?.name === 'AbortError' || /abort|timed? ?out/i.test(String(err?.message || ''))) return true;
    return httpStatus(err) === null;
  } catch {
    return true;
  }
}
