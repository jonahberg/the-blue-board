import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';

const now = Date.parse('2026-12-30T18:00:00Z');
function frame(xml, at = now) {
  const data = Buffer.from(xml ?? '');
  const header = Buffer.alloc(12);
  header.writeBigInt64BE(BigInt(at));
  header.writeInt32BE(xml == null ? -1 : data.length, 8);
  return Buffer.concat([header, data]);
}

function run(input, mode = '--sample') {
  const { status, stdout, stderr } = spawnSync('node', ['scripts/swim/meter.mjs', mode], {
    input: Buffer.concat(input), encoding: 'utf8', env: { PATH: process.env.PATH },
  });
  return { status, text: stdout + stderr };
}

const end = frame(null, now + 1500);
const flight = frame(`<fltdMessage acid="UAL123" flightRef="99999" depArpt="LAX" arrArpt="ORD"
  sourceTimeStamp="2026-12-30T18:00:00Z">
    <flightPlanInformation><routeOfFlight legacyFormat="SECRET"/></flightPlanInformation>
  </fltdMessage>`);
const flow = frame('<fiOutput/>');

describe('private receiver pipe', () => {
  it('handles multiline, split, empty and coalesced frames and prints only aggregates', () => {
    const large = frame('<fiOutput>' + 'sensitive'.repeat(16_384) + '</fiOutput>');
    const result = run([flight, large, frame(''), frame(Buffer.from([0xff])), frame('<tfmsStatusOutput/>'), end]);
    expect(result.status).toBe(0);
    expect(result.text).toContain('"deliveries": 5');
    expect(result.text).toContain('"droppedDeliveries": 2');
    expect(result.text).toContain('"statusDeliveries": 1');
    expect(result.text).toContain('"ualEvents": 1');
    expect(result.text).not.toMatch(/UAL123|99999|SECRET|sensitive|LAX|ORD/);
  });
  it('distinguishes the offline smoke check from a sample without United events', () => {
    expect(run([flight, flow, end], '--check').status).toBe(0);
    expect(run([flow, end]).status).toBe(2);
  });
  it('rejects missing trailers, trailing bytes, oversized frames and incomplete input', () => {
    const bad = frame('');
    bad.writeInt32BE(2_097_153, 8);
    for (const parts of [[flight], [flight, end, flow], [bad], [flight.subarray(0, 14)], [end]]) {
      const result = run(parts);
      expect(result.status).toBe(1);
      expect(result.text).not.toMatch(/SECRET|UAL123|"deliveries"/);
    }
  });
});
