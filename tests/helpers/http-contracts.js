import { expect, it, vi } from 'vitest';

// One scenario table, separate executions against each real handler.
export function clientIpCases(getClientIp) {
  it.each([
    ['prefers the edge IP', {'x-real-ip':'100.0.0.1','x-forwarded-for':'200.0.0.1, 201.0.0.1'},'100.0.0.1'],
    ['falls back to the first forwarded IP', {'x-forwarded-for':'200.0.0.1, 201.0.0.1'},'200.0.0.1'],
    ['handles absent addresses', {},'unknown'],
  ])('getClientIp %s', (_,headers,expected) => {
    expect(getClientIp({ headers })).toBe(expected);
  });
}

export function cronDenialCases(handler, makeReq, createRes) {
  it.each([['invalid', {authorization:'Bearer wrong'}], ['absent', {}]])(
    'rejects %s authorization before any upstream request', async (_, headers) => {
      const fetch = vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('unexpected upstream request'));
      try {
        const res = createRes();
        await handler(makeReq({ headers }),res);
        expect(res.statusCode).toBe(401);
        expect(fetch).not.toHaveBeenCalled();
      } finally { fetch.mockRestore(); }
    });
}
