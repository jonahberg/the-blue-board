import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import handler, { FAA_FAILURE_HOLD_MS, __resetFaaHandlerForTests } from '../api/faa.js';
import { __resetRateLimitersForTests } from '../api/_rate-limit.js';

// Captured upstream shapes (nasstatus.faa.gov) — these fixtures model the rich JSON and the XML
// degradation payloads the inline mocks in the tests below omit, so an upstream field rename (incident #5 class)
// that silently zeroes a signal fails a test instead of shipping green.
function loadFixture(name) {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
}
function loadFixtureText(name) {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}
const airportEventsRich = loadFixture('faa-airport-events.json');
const airportEventsMinimal = loadFixture('faa-airport-events-minimal.json');
const airportEventsPrograms = loadFixture('faa-airport-events-programs.json');
// The FAA's XML source as it answered on Dec 12 2026 at 21:08Z, trimmed to four airports (it also
// listed general-aviation closures at FLL, SAN and LAS).
const airportStatusXml = loadFixtureText('faa-airport-status-2026-12-12.xml');
// A quiet moment: the document's head with no Delay_type block (nothing in effect anywhere).
const QUIET_XML = '<AIRPORT_STATUS_INFORMATION><Update_Time>Sat Dec 12 21:08:42 2026 GMT</Update_Time><Dtd_File>http://www.fly.faa.gov/AirportStatus.dtd</Dtd_File></AIRPORT_STATUS_INFORMATION>';

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

function makeReq(overrides = {}) {
  return {
    method: 'GET',
    headers: { origin: 'http://localhost:3000' },
    ...overrides,
  };
}

// Minimal valid JSON API response (nasstatus.faa.gov/api/airport-events)
function mockJsonResponse(airports = []) {
  return {
    ok: true,
    json: async () => airports,
  };
}

// Minimal valid XML API response (nasstatus.faa.gov/api/airport-status-information)
function mockXmlResponse(xml = QUIET_XML) {
  return {
    ok: true,
    text: async () => xml,
  };
}

describe('FAA handler', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // Module state (JSON backoff, rate-limit buckets) must not leak between tests — each
    // test stands alone in any order (bunx vitest run --sequence.shuffle).
    __resetFaaHandlerForTests();
    __resetRateLimitersForTests();
  });

  it('rejects non-GET methods', async () => {
    const res = createRes();
    await handler(makeReq({ method: 'POST' }), res);
    expect(res.statusCode).toBe(405);
  });

  it('rejects forbidden origins', async () => {
    const res = createRes();
    await handler(makeReq({ headers: { origin: 'https://evil.com' } }), res);
    expect(res.statusCode).toBe(403);
  });

  it('allows theblueboard.co origin', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockJsonResponse([]));
    const res = createRes();
    await handler(makeReq({ headers: { origin: 'https://theblueboard.co' } }), res);
    expect(res.statusCode).toBe(200);
  });

  it('returns parsed airports from JSON primary', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockJsonResponse([
      {
        airportId: 'EWR',
        groundDelay: {
          impactingCondition: 'Wind',
          avgDelay: 30,
          maxDelay: 45,
        },
      },
    ]));

    const res = createRes();
    await handler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBe(1);
    expect(res.body[0].airportCode).toBe('EWR');
    expect(res.body[0].groundDelay).toBe(true);
    expect(res.body[0].programs[0].type).toBe('ground_delay');
    expect(res.body[0].programs[0].avgDelay).toBe(30);
  });

  it('returns empty array when no airports have events', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockJsonResponse([]));

    const res = createRes();
    await handler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('parses ground stop programs correctly', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockJsonResponse([
      {
        airportId: 'SFO',
        groundStop: {
          impactingCondition: 'Low Ceilings',
          endTime: '2026-04-04T15:00:00Z',
          probabilityOfExtension: 'Low',
        },
      },
    ]));

    const res = createRes();
    await handler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body[0].groundStop).toBe(true);
    expect(res.body[0].programs[0].type).toBe('ground_stop');
    expect(res.body[0].programs[0].reason).toBe('Low Ceilings');
  });

  it('sets appropriate cache headers', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockJsonResponse([]));

    const res = createRes();
    await handler(makeReq(), res);

    expect(res.headers['Cache-Control']).toMatch(/s-maxage=300/);
  });

  it('parses the rich airport-events fixture: ground/departure delays, config, notam', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockJsonResponse(airportEventsRich));

    const res = createRes();
    await handler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    const byCode = Object.fromEntries(res.body.map((a) => [a.airportCode, a]));
    expect(res.body.length).toBe(6);

    // Ground Delay Program (LGA): worst avg/max aggregated from the numeric JSON fields
    const lga = byCode.LGA;
    expect(lga.groundDelay).toBe(true);
    expect(lga.programs[0].type).toBe('ground_delay');
    expect(lga.avgDelay).toBe(18);
    expect(lga.maxDelay).toBe(54);
    expect(lga.runwayConfig.arrivalRate).toBe(25);

    // Departure Delay (RSW): "31 minutes"/"45 minutes"/"30" strings decoded to minutes
    const rsw = byCode.RSW;
    expect(rsw.departureDelay).toBe(true);
    expect(rsw.programs[0].type).toBe('departure_delay');
    expect(rsw.avgDelay).toBe(30);
    expect(rsw.minDelay).toBe(31);
    expect(rsw.maxDelay).toBe(45);
    expect(rsw.programs[0].trend).toBe('Increasing');

    // Config + NOTAM only, no active program (LAS): freeForm decoded, arrivalRate carried
    const las = byCode.LAS;
    expect(las.programs.length).toBe(0);
    expect(las.groundDelay).toBe(false);
    expect(las.runwayConfig.arrivalRate).toBe(56);
    expect(las.notam).toContain('NON SKED');
  });

  it('parses the minimal airport-events fixture: ground stop, config, de-icing', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockJsonResponse(airportEventsMinimal));

    const res = createRes();
    await handler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    const byCode = Object.fromEntries(res.body.map((a) => [a.airportCode, a]));

    const ewr = byCode.EWR;
    expect(ewr.groundStop).toBe(true);
    expect(ewr.programs[0].type).toBe('ground_stop');
    expect(ewr.programs[0].reason).toBe('weather');
    expect(ewr.programs[0].probabilityOfExtension).toBe('HIGH');

    const ord = byCode.ORD;
    expect(ord.deicing).toBe(true);
    expect(ord.runwayConfig.arrivalRate).toBe(76);
    expect(ord.runwayConfig.arrivalRunways).toBe('10L/10C');
    expect(ord.groundStop).toBe(false);
  });

  it('parses the closure and arrival-delay branches (the disruption-floor signals)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockJsonResponse(airportEventsPrograms));

    const res = createRes();
    await handler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    const byCode = Object.fromEntries(res.body.map((a) => [a.airportCode, a]));

    // Airport Closure (DCA): drives computeHubDisruptionMinutes' floor-60 — must not silently die
    const dca = byCode.DCA;
    expect(dca.closure).toBe(true);
    expect(dca.programs[0].type).toBe('closure');
    expect(dca.programs[0].reason).toBe('snow and ice removal');

    // Arrival Delay (BOS): min/max from arrivalDeparture, trend carried
    const bos = byCode.BOS;
    expect(bos.arrivalDelay).toBe(true);
    expect(bos.programs[0].type).toBe('arrival_delay');
    expect(bos.minDelay).toBe(16);
    expect(bos.maxDelay).toBe(30);
    expect(bos.programs[0].trend).toBe('Increasing');
  });

  // --- Tests below mutate module-level jsonFailCount backoff state ---

  it('falls back to XML when JSON primary fails', async () => {
    let callCount = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      callCount++;
      if (String(url).includes('airport-events')) {
        // JSON primary fails
        return { ok: false, status: 503 };
      }
      // XML fallback succeeds: a quiet moment, nothing in effect
      return mockXmlResponse(QUIET_XML);
    });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const res = createRes();
    await handler(makeReq(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([]);
    expect(callCount).toBe(2); // JSON + XML
    warnSpy.mockRestore();
  });

  it('returns 502 when both JSON and XML fail', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 500 });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const res = createRes();
    await handler(makeReq(), res);

    expect(res.statusCode).toBe(502);
    warnSpy.mockRestore();
  });

  it('returns 504 on timeout', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      Object.assign(new Error('aborted'), { name: 'AbortError' })
    );
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = createRes();
    await handler(makeReq(), res);

    expect(res.statusCode).toBe(504);
    errSpy.mockRestore();
  });

});

// Dec 12 2026: with the JSON source down, the XML reader answered 200 `[]` while the FAA's XML listed
// a ground delay program at Newark. It expected a layout the FAA does not send (the real document
// repeats <Delay_type> blocks, each with a <Name> and one *_List), and an answer it could not read
// was served, and kept, as "no programs".
describe('FAA handler — the XML source when the JSON source is down', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    __resetFaaHandlerForTests();
    __resetRateLimitersForTests();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  async function serveXml(xml) {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => (
      String(url).includes('airport-events') ? { ok: false, status: 503 } : mockXmlResponse(xml)
    ));
    const res = createRes();
    await handler(makeReq(), res);
    return res;
  }

  const doc = (blocks) => `<AIRPORT_STATUS_INFORMATION><Update_Time>Sat Dec 12 21:08:42 2026 GMT</Update_Time><Dtd_File>http://www.fly.faa.gov/AirportStatus.dtd</Dtd_File>${blocks}</AIRPORT_STATUS_INFORMATION>`;

  /** What a page reads from an answer: the flags, the notice, and each program's kind, reason and figures. */
  function meaning(airports) {
    return Object.fromEntries(airports.map((a) => [a.airportCode, {
      groundStop: a.groundStop, groundDelay: a.groundDelay, departureDelay: a.departureDelay, arrivalDelay: a.arrivalDelay, closure: a.closure,
      notam: a.notam,
      programs: a.programs.map((p) => ({
        type: p.type, reason: p.reason, minDelay: p.minDelay ?? null, maxDelay: p.maxDelay ?? null, trend: p.trend ?? null,
        // The JSON source alone gives departure delays an average.
        ...(p.type === 'ground_delay' ? { avgDelay: p.avgDelay } : {}),
      })),
    }]));
  }

  // The site's own /api/faa at the same minute, from the JSON source, for the same four airports. The
  // general-aviation closures there are notices (`notam`), not closures.
  const JSON_PATH_SAME_MINUTE = {
    EWR: {
      groundStop: false, groundDelay: true, departureDelay: false, arrivalDelay: false, closure: false,
      notam: 'TO NON SKED TRANSIENT GA ACFT EXC 24HR PPR 973-624-1660',
      programs: [{ type: 'ground_delay', reason: 'other', minDelay: null, maxDelay: 540, trend: null, avgDelay: 38 }],
    },
    DAL: {
      groundStop: false, groundDelay: false, departureDelay: true, arrivalDelay: false, closure: false,
      notam: null,
      programs: [{ type: 'departure_delay', reason: 'STAFF:Staffing', minDelay: 16, maxDelay: 30, trend: 'Increasing' }],
    },
    LAX: {
      groundStop: false, groundDelay: false, departureDelay: false, arrivalDelay: false, closure: false,
      notam: 'TO NON SKED TRANSIENT GA ACFT EXC 24HR PPR CTC ATLANTIC AVIATION 310-258-9884 OR SIGNATURE AVIATION 310-410-9605',
      programs: [],
    },
    HNL: {
      groundStop: false, groundDelay: false, departureDelay: false, arrivalDelay: false, closure: false,
      notam: 'TO F-35 VTOL',
      programs: [],
    },
  };

  it("reads the FAA's real document as the JSON source read the same minute", async () => {
    const res = await serveXml(airportStatusXml);
    expect(res.statusCode).toBe(200);
    expect(res.headers['X-BB-FAA-Stale']).toBeUndefined();
    expect(meaning(res.body)).toEqual(JSON_PATH_SAME_MINUTE);
    const ewr = res.body.find((a) => a.airportCode === 'EWR');
    expect(ewr).toMatchObject({ avgDelay: 38, maxDelay: 540 });
    expect(ewr.delays).toEqual([{ reason: 'other', type: 'ground_delay', avgDelay: 38, minDelay: null, maxDelay: 540, trend: null, endTime: null }]);
  });

  it('answers no programs for a well-formed document that lists none', async () => {
    const res = await serveXml(QUIET_XML);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('reads ground stops and arrival delays', async () => {
    // No captured document has held a ground stop, so this one's element names are not from the FAA's
    // feed: the reader takes any entry in the list that names an airport.
    const res = await serveXml(doc(
      '<Delay_type><Name>Ground Stop Programs</Name><Ground_Stop_List><Program><ARPT>SFO</ARPT><Reason>low ceilings</Reason><End_Time>3:00 pm PST</End_Time></Program></Ground_Stop_List></Delay_type>'
      + '<Delay_type><Name>General Arrival/Departure Delay Info</Name><Arrival_Departure_Delay_List><Delay><ARPT>BOS</ARPT><Reason>WX:Low Ceilings</Reason><Arrival_Departure Type="Arrival"><Min>31 minutes</Min><Max>45 minutes</Max><Trend>Decreasing</Trend></Arrival_Departure></Delay></Arrival_Departure_Delay_List></Delay_type>',
    ));
    expect(res.statusCode).toBe(200);
    expect(meaning(res.body)).toEqual({
      SFO: {
        groundStop: true, groundDelay: false, departureDelay: false, arrivalDelay: false, closure: false, notam: null,
        programs: [{ type: 'ground_stop', reason: 'low ceilings', minDelay: null, maxDelay: null, trend: null }],
      },
      BOS: {
        groundStop: false, groundDelay: false, departureDelay: false, arrivalDelay: true, closure: false, notam: null,
        programs: [{ type: 'arrival_delay', reason: 'WX:Low Ceilings', minDelay: 31, maxDelay: 45, trend: 'Decreasing' }],
      },
    });
    // A clock time with no date is not the JSON path's end time (an absolute ISO time): it is left out,
    // so no reader takes "1500" for a moment in 1970.
    expect(res.body[0].programs[0].endTime).toBeNull();
    expect(res.body[0].delays[0].endTime).toBeNull();
  });

  it('keeps a ground stop’s end time only when it is an absolute time', async () => {
    const stop = (end) => doc(`<Delay_type><Name>Ground Stop Programs</Name><Ground_Stop_List><Program><ARPT>SFO</ARPT><Reason>low ceilings</Reason><End_Time>${end}</End_Time></Program></Ground_Stop_List></Delay_type>`);
    for (const [end, kept] of [['1500', null], ['3:00 pm PST', null], ['2026-12-12T23:00:00Z', '2026-12-12T23:00:00Z']]) {
      __resetFaaHandlerForTests();
      __resetRateLimitersForTests();
      const res = await serveXml(stop(end));
      expect(res.statusCode).toBe(200);
      expect(res.body[0].programs[0].endTime, end).toBe(kept);
    }
  });

  // Dec 12 2026 review: the reader called a closure "whole" from the absence of routine words, so
  // "AD AP CLSD HEL …" (helicopters) and "AD AP CLSD FOR ACFT WITH WINGSPAN …" read as Newark and San
  // Francisco closed. Only the plain form is a closure now: the closure words, then nothing but the
  // NOTAM's own validity. Anything else after them, or no closure words at all, is a notice.
  const closures = (...entries) => doc('<Delay_type><Name>Airport Closures</Name><Airport_Closure_List>'
    + entries.map(([code, reason]) => `<Airport><ARPT>${code}</ARPT><Reason>${reason}</Reason><Start>Dec 12 at 15:00 UTC.</Start><Reopen>Dec 13 at 15:00 UTC.</Reopen></Airport>`).join('')
    + '</Airport_Closure_List></Delay_type>');

  it('a closure of the whole airport, with or without its validity window, is a closure', async () => {
    const res = await serveXml(closures(
      ['BUF', '!BUF 12/045 BUF AD AP CLSD 2612121500-2612121700'],
      ['ROC', '!ROC 12/046 ROC AD AP CLSD'],
      ['SYR', '!SYR 12/047 SYR AD AP CLSD 2612121500-PERM'],
    ));
    expect(res.statusCode).toBe(200);
    const byCode = Object.fromEntries(res.body.map((a) => [a.airportCode, a]));
    expect(byCode.BUF).toMatchObject({ closure: true, notam: null, programs: [{ type: 'closure', reason: '!BUF 12/045 BUF AD AP CLSD 2612121500-2612121700' }] });
    expect(byCode.ROC).toMatchObject({ closure: true, notam: null, programs: [{ type: 'closure', reason: '!ROC 12/046 ROC AD AP CLSD' }] });
    expect(byCode.SYR).toMatchObject({ closure: true, notam: null });
  });

  it('anything after the closure words makes it a notice: a class of aircraft, a purpose, set hours, an exception', async () => {
    const res = await serveXml(closures(
      ['SFO', '!SFO 12/071 SFO AD AP CLSD HEL 2612121500-2612131500'],
      ['EWR', '!EWR 12/072 EWR AD AP CLSD FOR ACFT WITH WINGSPAN MORE THAN 214FT 2612121500-2612131500'],
      ['BUF', '!BUF 12/045 BUF AD AP CLSD SNOW REMOVAL 2612121500-2612121700'],
      ['ASE', '!ASE 12/003 ASE AD AP CLSD DLY 0700-1300 2612010700-2703011300'],
      ['ORD', '!ORD 12/080 ORD AD AP CLSD EXC PPR 2612121500-2612131500'],
    ));
    expect(res.statusCode).toBe(200);
    const byCode = Object.fromEntries(res.body.map((a) => [a.airportCode, a]));
    expect(res.body.every((a) => a.closure === false && a.programs.length === 0 && a.delays.length === 0)).toBe(true);
    expect(byCode.SFO.notam).toBe('HEL');
    expect(byCode.EWR.notam).toBe('FOR ACFT WITH WINGSPAN MORE THAN 214FT');
    expect(byCode.BUF.notam).toBe('SNOW REMOVAL');
    expect(byCode.ASE.notam).toBe('DLY 0700-1300');
    expect(byCode.ORD.notam).toBe('EXC PPR');
  });

  it('when the reader cannot tell, it is a notice: no closure words, a runway, an empty reason', async () => {
    const res = await serveXml(closures(
      ['DCA', 'Runway closed for snow and ice removal operations in progress now'],
      ['IAD', '!IAD 12/090 IAD RWY 01L/19R CLSD 2612121500-2612131500'],
      ['DEN', ''],
    ));
    expect(res.statusCode).toBe(200);
    const byCode = Object.fromEntries(res.body.map((a) => [a.airportCode, a]));
    expect(res.body.every((a) => a.closure === false && a.programs.length === 0)).toBe(true);
    expect(byCode.DCA.notam).toBe('Runway closed for snow and ice removal operations in progress now');
    expect(byCode.IAD.notam).not.toBeNull();
    expect(byCode.DEN.notam).toBeNull();
  });

  it('a block that names no airport (an airspace flow program) is passed over', async () => {
    const res = await serveXml(doc(
      '<Delay_type><Name>Airspace Flow Programs</Name><Airspace_Flow_List><Airspace_Flow><CTL_Element>FCAA05</CTL_Element><Reason>WEATHER / THUNDERSTORMS</Reason><Avg>50 minutes</Avg></Airspace_Flow></Airspace_Flow_List></Delay_type>'
      + '<Delay_type><Name>Ground Delay Programs</Name><Ground_Delay_List><Ground_Delay><ARPT>EWR</ARPT><Reason>other</Reason><Avg>38 minutes</Avg><Max>9 hours</Max></Ground_Delay></Ground_Delay_List></Delay_type>',
    ));
    expect(res.statusCode).toBe(200);
    expect(res.body.map((a) => a.airportCode)).toEqual(['EWR']);
    expect(res.body[0].groundDelay).toBe(true);
  });

  // Dec 12 2026 review: a byte-order mark or whitespace before the XML declaration, or an attribute on a
  // list element, made the whole document unreadable. Neither changes what it says.
  it('reads the same document with a byte-order mark or whitespace first, or an attribute on a list', async () => {
    const declared = `<?xml version="1.0" encoding="UTF-8"?>${airportStatusXml}`;
    const forms = {
      'a byte-order mark before the declaration': `\uFEFF${declared}`,
      'whitespace before the declaration': `\r\n  ${declared}`,
      'a byte-order mark, no declaration': `\uFEFF${airportStatusXml}`,
      'an attribute on a list element': airportStatusXml.replace('<Ground_Delay_List>', '<Ground_Delay_List count="1">').replace('<Airport_Closure_List>', '<Airport_Closure_List updated="2026-12-12T21:08:42Z">'),
    };
    for (const [what, xml] of Object.entries(forms)) {
      __resetFaaHandlerForTests();
      __resetRateLimitersForTests();
      const res = await serveXml(xml);
      expect(res.statusCode, what).toBe(200);
      expect(meaning(res.body), what).toEqual(JSON_PATH_SAME_MINUTE);
    }
  });

  // Dec 12 2026 review: an attribute on a value element ("<Reason lang=\"en\">") parses to an object, which
  // reached the answer as the reason "[object Object]" (and "<Avg unit=\"min\">" as no delay). A value
  // element is read by its own text; one with no text is missing, as an absent element is.
  /** Every string anywhere in an answer. */
  const stringsIn = (v) => (Array.isArray(v) ? v.flatMap(stringsIn) : v && typeof v === 'object' ? Object.values(v).flatMap(stringsIn) : typeof v === 'string' ? [v] : []);
  const withAttributes = (xml) => xml.replace(/<(ARPT|Reason|Avg|Max|Min|Trend|Start|Reopen|Update_Time|Dtd_File|Name|End_Time)>/g, '<$1 x="1">');

  it('reads a value element that carries an attribute by its own text: no "[object" anywhere in the answer', async () => {
    const real = withAttributes(airportStatusXml);
    expect(real).toContain('<Reason x="1">other</Reason>');
    const res = await serveXml(real);
    expect(res.statusCode).toBe(200);
    expect(meaning(res.body)).toEqual(JSON_PATH_SAME_MINUTE);
    expect(stringsIn(res.body).filter((s) => s.includes('[object'))).toEqual([]);

    __resetFaaHandlerForTests();
    __resetRateLimitersForTests();
    const stop = await serveXml(withAttributes(doc('<Delay_type><Name>Ground Stop Programs</Name><Ground_Stop_List><Program><ARPT>SFO</ARPT><Reason>low ceilings</Reason><End_Time>2026-12-12T23:00:00Z</End_Time></Program></Ground_Stop_List></Delay_type>'
      + '<Delay_type><Name>General Arrival/Departure Delay Info</Name><Arrival_Departure_Delay_List><Delay><ARPT>BOS</ARPT><Reason>WX:Low Ceilings</Reason><Arrival_Departure Type="Arrival"><Min>31 minutes</Min><Max>45 minutes</Max><Trend>Decreasing</Trend></Arrival_Departure></Delay></Arrival_Departure_Delay_List></Delay_type>')));
    expect(stop.statusCode).toBe(200);
    expect(stop.body.map((a) => a.programs[0])).toEqual([
      { type: 'ground_stop', reason: 'low ceilings', endTime: '2026-12-12T23:00:00Z' },
      { type: 'arrival_delay', reason: 'WX:Low Ceilings', minDelay: 31, maxDelay: 45, trend: 'Decreasing' },
    ]);
    expect(stringsIn(stop.body).filter((s) => s.includes('[object'))).toEqual([]);
  });

  it('a value element with an attribute and no text is missing, as an absent one is', async () => {
    const res = await serveXml(doc('<Delay_type><Name>Ground Delay Programs</Name><Ground_Delay_List><Ground_Delay><ARPT x="1">EWR</ARPT><Reason lang="en"/><Avg unit="min"/><Max>9 hours</Max></Ground_Delay></Ground_Delay_List></Delay_type>'));
    expect(res.statusCode).toBe(200);
    expect(res.body[0].programs).toEqual([{ type: 'ground_delay', reason: '', avgDelay: null, maxDelay: 540 }]);
    expect(res.body[0].delays[0].reason).toBe('ground_delay');
    expect(stringsIn(res.body).filter((s) => s.includes('[object'))).toEqual([]);
  });

  // A document the reader cannot fully read is a failed fetch, never "no programs".
  const UNREADABLE = {
    'an empty body': '',
    'an HTML page': '<html><body>Access Denied</body></html>',
    'a root with no report in it': '<AIRPORT_STATUS_INFORMATION></AIRPORT_STATUS_INFORMATION>',
    'a document cut off mid-way': airportStatusXml.slice(0, 900),
    'the layout the reader used to expect': doc('<Delay_type><Ground_Delay><Delay><ARPT>ORD</ARPT><Reason>WEATHER / THUNDERSTORMS</Reason><Avg>45 minutes</Avg><Max>1 hour</Max></Delay></Ground_Delay></Delay_type>'),
    'a known list whose entries name no airport': doc('<Delay_type><Name>Ground Delay Programs</Name><Ground_Delay_List><Ground_Delay><Airport>EWR</Airport><Reason>other</Reason><Avg>38 minutes</Avg></Ground_Delay></Ground_Delay_List></Delay_type>'),
    'an unknown list that names airports': doc('<Delay_type><Name>Ground Stop Programs</Name><Ground_Stop_Programs><Program><ARPT>SFO</ARPT><Reason>low ceilings</Reason></Program></Ground_Stop_Programs></Delay_type>'),
    'an airport element with no text': doc('<Delay_type><Name>Ground Delay Programs</Name><Ground_Delay_List><Ground_Delay><ARPT x="1"/><Reason>other</Reason><Avg>38 minutes</Avg></Ground_Delay></Ground_Delay_List></Delay_type>'),
    'a report time with no text': '<AIRPORT_STATUS_INFORMATION><Update_Time zone="GMT"/></AIRPORT_STATUS_INFORMATION>',
    'a delay that is neither arrival nor departure': doc('<Delay_type><Name>General Arrival/Departure Delay Info</Name><Arrival_Departure_Delay_List><Delay><ARPT>DAL</ARPT><Reason>STAFF:Staffing</Reason><Arrival_Departure><Min>16 minutes</Min><Max>30 minutes</Max></Arrival_Departure></Delay></Arrival_Departure_Delay_List></Delay_type>'),
  };
  for (const [what, xml] of Object.entries(UNREADABLE)) {
    it(`${what}: the FAA status is unavailable (502), not "no programs"`, async () => {
      const res = await serveXml(xml);
      expect(res.statusCode).toBe(502);
      expect(res.body).toEqual({ error: 'Upstream service unavailable' });
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('no last-known-good answer to serve'));
    });
  }
});

// Nov 7 2026: nasstatus.faa.gov answered 403 on BOTH endpoints for ~4 minutes and the handler
// returned the site's only 502s of the week. A recent real answer is now served instead, flagged
// with X-BB-FAA-Stale (the body is a bare array, so the flag cannot live in it).
describe('FAA handler — last-known-good when both sources fail', () => {
  const GOOD = [{ airportId: 'EWR', groundStop: { impactingCondition: 'Thunderstorms' } }];
  const T0 = new Date('2026-11-07T05:36:58Z');

  beforeEach(() => {
    vi.restoreAllMocks();
    __resetFaaHandlerForTests();
    __resetRateLimitersForTests();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.useRealTimers());

  async function serveOnce(fetchImpl) {
    vi.spyOn(globalThis, 'fetch').mockImplementation(fetchImpl);
    const res = createRes();
    await handler(makeReq(), res);
    return res;
  }
  const good = async () => mockJsonResponse(GOOD);
  const bothForbidden = async () => ({ ok: false, status: 403 });
  const aborted = async () => { throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }); };
  const later = (ms) => vi.setSystemTime(new Date(T0.getTime() + ms));

  it('replays the Nov 7 burst: JSON 403 + XML 403, 23 minutes after a good answer → that answer, flagged stale', async () => {
    const first = await serveOnce(good);
    expect(first.statusCode).toBe(200);
    expect(first.headers['X-BB-FAA-Stale']).toBeUndefined();

    later(23 * 60_000);
    const res = await serveOnce(bothForbidden);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(first.body);
    expect(res.headers['X-BB-FAA-Stale']).toBe(String(23 * 60));
    // Short CDN life so the next request asks FAA again — not the 300s a fresh answer gets.
    expect(res.headers['Cache-Control']).toBe('s-maxage=60');
    expect(console.error).not.toHaveBeenCalled();
  });

  it('a timeout on both sources also serves the last good answer instead of a 504', async () => {
    await serveOnce(good);
    later(60_000);
    const res = await serveOnce(aborted);
    expect(res.statusCode).toBe(200);
    expect(res.headers['X-BB-FAA-Stale']).toBe('60');
    expect(res.body[0].airportCode).toBe('EWR');
  });

  it('past 30 minutes the last good answer is too old: the error stands, and is logged as one', async () => {
    await serveOnce(good);
    later(30 * 60_000 + 1000);
    const res = await serveOnce(bothForbidden);
    expect(res.statusCode).toBe(502);
    expect(res.headers['X-BB-FAA-Stale']).toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('XML fallback returned 403'));
  });

  it('never lets a stale serve outlive the age limit at the CDN', async () => {
    await serveOnce(good);
    later(30 * 60_000 - 20_000);
    const res = await serveOnce(bothForbidden);
    expect(res.statusCode).toBe(200);
    expect(res.headers['Cache-Control']).toBe('s-maxage=20');
  });

  it('a fresh answer after a stale serve is served normally and becomes the new last good', async () => {
    await serveOnce(good);
    later(5 * 60_000);
    await serveOnce(bothForbidden);
    later(6 * 60_000);
    const fresh = await serveOnce(async () => mockJsonResponse([]));
    expect(fresh.statusCode).toBe(200);
    expect(fresh.body).toEqual([]);
    expect(fresh.headers['X-BB-FAA-Stale']).toBeUndefined();
    expect(fresh.headers['Cache-Control']).toMatch(/s-maxage=300/);

    later(7 * 60_000);
    const stale = await serveOnce(bothForbidden);
    expect(stale.body).toEqual([]); // "no programs" is a real answer, and the newest one
    expect(stale.headers['X-BB-FAA-Stale']).toBe('60');
  });

  it('an XML body the reader cannot read is never answered or stored as "no programs"', async () => {
    const xmlOnly = (xml) => async (url) => (
      String(url).includes('airport-events') ? { ok: false, status: 403 } : mockXmlResponse(xml)
    );
    const wrongLayout = '<AIRPORT_STATUS_INFORMATION><Update_Time>Sat Dec 12 21:08:42 2026 GMT</Update_Time><Delay_type><Ground_Delay><Delay><ARPT>EWR</ARPT><Reason>other</Reason></Delay></Ground_Delay></Delay_type></AIRPORT_STATUS_INFORMATION>';
    // No last good yet: the error the page reads as "FAA status unavailable", not an empty list.
    for (const xml of ['', '<html><body>Access Denied</body></html>', wrongLayout]) {
      __resetFaaHandlerForTests();
      const res = await serveOnce(xmlOnly(xml));
      expect(res.statusCode).toBe(502);
      expect(res.headers['X-BB-FAA-Stale']).toBeUndefined();
    }

    // With a good answer on hand, the unreadable body is not believed over it…
    for (const xml of ['<html><body>Access Denied</body></html>', wrongLayout]) {
      __resetFaaHandlerForTests();
      vi.setSystemTime(T0);
      await serveOnce(good);
      later(60_000);
      const res = await serveOnce(xmlOnly(xml));
      expect(res.statusCode).toBe(200);
      expect(res.body[0].airportCode).toBe('EWR');
      expect(res.headers['X-BB-FAA-Stale']).toBe('60');
      // …and it did not replace it.
      later(120_000);
      const again = await serveOnce(bothForbidden);
      expect(again.body[0].airportCode).toBe('EWR');
      expect(again.headers['X-BB-FAA-Stale']).toBe('120');
    }
  });
});

// Dec 12 2026 review: with both sources failing and no recent good answer, the truthful 502 replaced a
// 200 the edge kept for 60 seconds. A limit keeps the 502 without asking the FAA on every request: for
// FAA_FAILURE_HOLD_MS after such a failure this server answers the same way, and logs it once.
describe('FAA handler — after both sources fail with nothing to serve', () => {
  const T0 = new Date('2026-12-12T21:10:00Z');
  beforeEach(() => {
    vi.restoreAllMocks();
    __resetFaaHandlerForTests();
    __resetRateLimitersForTests();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.useRealTimers());

  const at = (ms) => vi.setSystemTime(new Date(T0.getTime() + ms));
  async function serve() {
    const res = createRes();
    await handler(makeReq(), res);
    return res;
  }

  it('is 30 seconds', () => {
    expect(FAA_FAILURE_HOLD_MS).toBe(30_000);
  });

  it('ten requests inside the window: one pair of upstream requests, one error logged, the same 502 each time', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 503 });
    for (let i = 0; i < 10; i++) {
      at(i * 3000); // 0 s to 27 s
      const res = await serve();
      expect(res.statusCode).toBe(502);
      expect(res.body).toEqual({ error: 'Upstream service unavailable' });
    }
    expect(fetchSpy).toHaveBeenCalledTimes(2); // the JSON source, then the XML one, once
    expect(console.error).toHaveBeenCalledTimes(1);

    // After the window the FAA is asked again, and a new failure is logged again.
    at(FAA_FAILURE_HOLD_MS + 1000);
    const again = await serve();
    expect(again.statusCode).toBe(502);
    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it('a timeout is held as the 504 it was', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    expect((await serve()).statusCode).toBe(504);
    at(10_000);
    const held = await serve();
    expect(held.statusCode).toBe(504);
    expect(held.body).toEqual({ error: 'Upstream timeout' });
    expect(fetchSpy).toHaveBeenCalledTimes(2); // both sources, on the first request only
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it('a success after the window clears it: the next failure serves that answer, marked stale', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 503 });
    expect((await serve()).statusCode).toBe(502);
    at(FAA_FAILURE_HOLD_MS + 1000);
    fetchSpy.mockResolvedValue(mockJsonResponse([{ airportId: 'EWR', groundDelay: { impactingCondition: 'other', avgDelay: 38 } }]));
    const fresh = await serve();
    expect(fresh.statusCode).toBe(200);
    at(FAA_FAILURE_HOLD_MS + 6000);
    fetchSpy.mockResolvedValue({ ok: false, status: 503 });
    const stale = await serve();
    expect(stale.statusCode).toBe(200);
    expect(stale.body[0].airportCode).toBe('EWR');
    expect(stale.headers['X-BB-FAA-Stale']).toBe('5');
  });
});
