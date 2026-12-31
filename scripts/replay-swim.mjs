// Read-only TFMS experiment. See docs/swim-replay.md. No provider, DB, or network access.
import { createReadStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createSwimReplay } from '../src/lib/swim-replay.js';
import { parseTfms } from '../src/lib/swim-tfms.js';

const args = process.argv.slice(2);
let history;
if (args[0] === '--history') {
  args.shift();
  history = JSON.parse(readFileSync(args.shift(), 'utf8'));
  if (!Array.isArray(history) || !history.every(row => Array.isArray(row) && row.length === 6)) {
    throw new Error('Expected an array of six-column flight_history tuples');
  }
}
if (!args.length || args.some(a => a.startsWith('-') && a !== '-') || (args.includes('-') && args.length > 1)) {
  console.error('Usage: node scripts/replay-swim.mjs [--history history.json] file.jsonl [...] | -');
  process.exit(2);
}

const replay = createSwimReplay();
let deliveries = 0;
for (const arg of args) {
  const input = arg === '-' ? process.stdin : createReadStream(arg);
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    deliveries++;
    let row;
    try { row = JSON.parse(line); } catch { /* never print the original message */ }
    if (!Array.isArray(row) || !Number.isSafeInteger(row[0]) || row[0] <= 0 || typeof row[2] !== 'string') {
      throw new Error('Invalid delivery at record ' + deliveries);
    }
    for (const event of parseTfms(row[2], row[0])) replay.add(event);
  }
}
const metrics = replay.summary(history);
if (!metrics.events) throw new Error('No United flight events in input');
console.log(JSON.stringify({ deliveries, ...metrics }, null, 2));
