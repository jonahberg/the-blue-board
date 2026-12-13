// Refuses every outgoing connection for the test file that loads it, so a stub that fails to attach
// (a mock path that does not match, a module imported before its mock) makes the test fail instead
// of sending a real request. Load it from `vi.hoisted`, which runs before any import:
//
//   await vi.hoisted(async () => { await import('./helpers/no-network.js'); });
//
// Covers fetch, every TCP and TLS connection (http, https, web-push and undici all go through
// net.Socket.prototype.connect), and DNS lookups. Tests then stub `fetch` with their own fake; the
// refusal stays underneath it. `restoreNetwork()` puts the originals back (from afterAll), since
// Node's built-in modules are shared by every test file a worker runs.

import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

/** Every refused attempt, in order: `'fetch'`, `'net.connect'`, `'dns.lookup'`, … */
export const refusedAttempts = [];

function refuse(what) {
  return function refused() {
    refusedAttempts.push(what);
    throw new Error(`network refused in tests: ${what}`);
  };
}

const saved = [];
function swap(target, key, what) {
  saved.push([target, key, target[key]]);
  target[key] = refuse(what);
}

swap(globalThis, 'fetch', 'fetch');
swap(net.Socket.prototype, 'connect', 'net.connect');
swap(net, 'connect', 'net.connect');
swap(net, 'createConnection', 'net.connect');
swap(tls, 'connect', 'tls.connect');
swap(http, 'request', 'http.request');
swap(http, 'get', 'http.request');
swap(https, 'request', 'https.request');
swap(https, 'get', 'https.request');
swap(dns, 'lookup', 'dns.lookup');
swap(dns.promises, 'lookup', 'dns.lookup');

/** Put the real functions back. */
export function restoreNetwork() {
  while (saved.length) {
    const [target, key, original] = saved.pop();
    target[key] = original;
  }
}
