import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSwimLive } from '../../src/lib/swim-live.js';

// Receiver sends big-endian receipt time (long), length (int), then UTF-8 XML.
// A dropped body has length zero. Only -1 marks a complete sample.
const limit = 2 * 1024 * 1024;
const header = Buffer.alloc(12);
const body = Buffer.allocUnsafe(limit);
const decode = new TextDecoder('utf-8', { fatal: true });
const live = createSwimLive();
const warmup = {};
let headerBytes = 0, bodyBytes = 0, length, at, finished = false;
let first, lastPrint, last, longestGapMs = 0;

function consume(chunk, check) {
  let i = 0;
  while (i < chunk.length) {
    if (finished) throw Error();
    if (headerBytes < 12) {
      const n = chunk.copy(header, headerBytes, i, i + 12 - headerBytes);
      i += n;
      headerBytes += n;
      if (headerBytes < 12) continue;
      at = Number(header.readBigInt64BE());
      length = header.readInt32BE(8);
      if (!Number.isSafeInteger(at) || at <= 0 || length < -1 || length > limit) throw Error();
      if (length === -1) {
        finished = true;
        continue;
      }
    }
    const n = chunk.copy(body, bodyBytes, i, i + length - bodyBytes);
    bodyBytes += n;
    i += n;
    if (bodyBytes < length) continue;
    let xml = '';
    try { xml = decode.decode(body.subarray(0, length)); } catch { /* count malformed UTF-8 as a drop */ }
    live.accept(xml, at);
    headerBytes = bodyBytes = 0;
    first ??= at;
    for (const seconds of [60, 180]) {
      if (at - first >= seconds * 1000 && warmup[`tracksAt${seconds}s`] == null) {
        const current = live.snapshot(at);
        warmup[`tracksAt${seconds}s`] = current.positionFlights;
        warmup[`matchedAt${seconds}s`] = current.positionedWithPlan;
      }
    }
    longestGapMs = Math.max(longestGapMs, at - (last ?? at));
    last = at;
    if (!check && (lastPrint == null || at - lastPrint >= 30_000)) {
      const s = live.snapshot(at);
      console.log(`${Math.floor((at - first) / 1000)}s   ${s.deliveries} messages   ${s.positionFlights} fresh United tracks   ${s.positionedWithPlan} with a plan`);
      lastPrint = at;
    }
  }
}

try {
  const mode = process.argv[2];
  if (mode !== '--check' && mode !== '--sample') throw Error();
  const check = mode === '--check';
  for await (const chunk of process.stdin) consume(chunk, check);
  if (!finished || !first) throw Error();
  const s = live.snapshot(at);
  if (check) {
    if (s.deliveries !== 2 || s.flowDeliveries !== 1 || s.ualEvents !== 1 || s.routeFlights !== 1) throw Error();
    console.log('Offline check passed. Both JMS message formats reached the parser.');
  } else {
    const summary = { ...s, ...warmup, durationMs: at - first, longestGapMs };
    if (!Object.values(summary).every(Number.isSafeInteger)) throw Error();
    const report = JSON.stringify(summary, null, 2) + '\n';
    console.log(report);
    if (process.env.SWIM_REPORT_DIR) {
      const name = `TFMS-summary-${Date.now()}.json`;
      writeFileSync(join(process.env.SWIM_REPORT_DIR, name), report, { flag: 'wx', mode: 0o600 });
      console.log(`Saved ${name} beside the launcher.`);
    }
    if (!s.flightDeliveries || !s.ualEvents) {
      console.error('Sample contained no recognized United events. Check service selection and message format.');
      process.exitCode = 2;
    } else {
      console.log(s.positionFlights
        ? 'United events and fresh tracks received. Coverage starts from an empty cache.'
        : 'United events received. No fresh tracks at the end of this sample.');
    }
  }
} catch {
  console.error('Incomplete stream, invalid frame or summary write failure.');
  process.exitCode = 1;
}
