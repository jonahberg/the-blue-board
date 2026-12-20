// Provider error messages and details can echo email addresses, push URLs and rejected
// rows. Log a short diagnostic instead. Never stringify an unknown object or message.
const DIAGNOSTICS = new Set([
  'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED',
  'AbortError', 'TimeoutError', 'rate_limit_exceeded', 'validation_error',
  'invalid_api_key', 'missing_api_key', 'application_error', 'restricted_api_key',
]);

export function providerDiagnostic(error: unknown): string {
  if (!error || typeof error !== 'object') return 'provider error';
  const { code, name, statusCode, message } = error as Record<string, unknown>;
  // SQLSTATE and PostgREST are codes, not a server's free-form explanation.
  if (typeof code === 'string' && /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(code)) return code;
  if (message === 'statement timeout') return 'statement timeout';
  const tag = [code, name].find((v): v is string => typeof v === 'string' && DIAGNOSTICS.has(v));
  const status = typeof statusCode === 'number' && Number.isInteger(statusCode) && statusCode >= 400 && statusCode < 600
    ? ' ' + statusCode : '';
  return (tag ?? 'provider error') + status;
}
