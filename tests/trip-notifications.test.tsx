// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WatchProvider, useWatch } from '../src/app/state/watch';
import type { WatchValue } from '../src/app/state/watch';
import { MAX_CONNECTION_MINUTES } from '../src/lib/connection-pairing.js';
import { TripNotifications, UnmatchedTripAlert } from '../src/app/views/myflight/TripNotifications';
import { checkedTrip } from '../src/app/state/trip-alerts';

const watchKey = 'bb_watched_flights';
const choiceKey = 'bb_push_connection';
const now = Math.floor(Date.now() / 1000);
const pair = {
  inbound: { flight: 'UA1215', route: 'ALB→ORD', dep: now + 1800 },
  outbound: { flight: 'UA786', route: 'ORD→LGA', dep: now + 14400 },
};
const legs = [pair.inbound, pair.outbound].map((leg) => ({ ...leg, connectionDep: leg.dep, ts: 1, status: '' }));
const describeLeg = ({ flight, route, dep }: typeof pair.inbound) => ({
  w: { flight },
  td: {
    origin: { iata: route.slice(0, 3) }, destination: { iata: route.slice(-3) },
    departure: { gate: { scheduled: new Date(dep * 1000).toISOString() } },
    arrival: { gate: { scheduled: new Date((dep + 7200) * 1000).toISOString() } },
  },
});
const conn = { hub: 'ORD', inbound: describeLeg(pair.inbound), outbound: describeLeg(pair.outbound) };
let watch: WatchValue;
function Probe({ connections }: { connections: typeof conn[] }) {
  watch = useWatch();
  return <>
    <UnmatchedTripAlert connections={connections} />
    {connections.map((item, i) => <TripNotifications key={i} conn={item} />)}
  </>;
}
const request = vi.fn();
const sent: Array<{ connections?: unknown[]; watches: { flight: string }[] }> = [];
const response = vi.fn();
beforeEach(() => {
  localStorage.setItem(watchKey, JSON.stringify(legs));
  vi.stubGlobal('Notification', { permission: 'granted', requestPermission: request });
  vi.stubGlobal('PushManager', class {});
  const push = { endpoint: 'https://push.example/id', toJSON: () => ({ keys: {} }), unsubscribe: vi.fn() };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true, value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => push } }) },
  });
  vi.stubGlobal('fetch', async (_path: string, opts?: RequestInit) => {
    if (!opts?.body) return Response.json({ configured: true, vapidPublicKey: 'BAAA' });
    const body = JSON.parse(String(opts.body));
    sent.push(body);
    return response() ?? Response.json({ success: true, connections: body.connections?.length || 0 });
  });
});
afterEach(() => {
  cleanup();
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  vi.unstubAllGlobals();
  localStorage.clear();
  vi.resetAllMocks();
  sent.length = 0;
});
async function mount(connections = [conn]) {
  await act(async () => { render(<WatchProvider><Probe connections={connections} /></WatchProvider>); });
}
async function click(name: string) {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
}
const turnOn = 'Turn on connection alert';
const turnOff = 'Turn off connection alert';

it('shares only the opted-in routes, prioritises them and keeps them through unrelated updates', async () => {
  await mount();
  expect(sent).toHaveLength(0);
  await act(async () => { watch.add('UA1', 'SFO→SIN', '', now + 2200); });
  expect(sent[0]).not.toHaveProperty('connections');
  await click(turnOn);
  expect(request).not.toHaveBeenCalled();
  expect(sent.at(-1)).toMatchObject({ connections: [pair] });
  expect(sent.at(-1)?.watches).toEqual([{ flight: 'UA1215' }, { flight: 'UA786' }, { flight: 'UA1' }]);
  expect(screen.getByText(/Connection alert on/)).toBeTruthy();
  await act(async () => { watch.add('UA2', 'SIN→SFO', '', now + 1200); });
  expect(sent.at(-1)?.connections).toEqual([pair]);
  await click(turnOff);
  expect(sent.at(-1)?.connections).toEqual([]);
  expect(localStorage.getItem(choiceKey)).toBeNull();
  expect(watch.watched).toHaveLength(4);
});

it('shares one permission request with the standard watch panel and only posts once', async () => {
  vi.stubGlobal('Notification', { permission: 'default', requestPermission: request });
  request.mockImplementation(async () => {
    await Promise.resolve();
    Object.assign(Notification, { permission: 'granted' });
    return 'granted';
  });
  await mount();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: turnOn }));
    await watch.push.enable();
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(sent).toHaveLength(1);
  expect(sent[0].connections).toEqual([pair]);
});

it('leaves the pair private if permission is declined', async () => {
  vi.stubGlobal('Notification', { permission: 'default', requestPermission: request });
  request.mockResolvedValue('denied');
  await mount();
  await click(turnOn);
  expect(localStorage.getItem(choiceKey)).toBeNull();
  expect(sent).toHaveLength(0);
  expect(screen.getByText(/blocked in your browser/)).toBeTruthy();
});

it('revokes on watch removal and never silently revives the pair when the number is re-added', async () => {
  await mount();
  await click(turnOn);
  await act(async () => { watch.toggle('UA786'); });
  expect(sent.at(-1)).toMatchObject({ connections: [], watches: [{ flight: 'UA1215' }] });
  expect(localStorage.getItem(choiceKey)).toBeNull();
  await act(async () => { watch.add('UA786'); });
  expect(sent.at(-1)).not.toHaveProperty('connections');
});

it('requires a server acknowledgement and retries an unconfirmed removal on the next visit', async () => {
  await mount();
  response.mockReturnValueOnce(Response.json({ success: true }));
  await click(turnOn);
  expect(screen.queryByText(/Connection alert on/)).toBeNull();
  await click('Retry connection alert');
  response.mockReturnValueOnce(Response.json({ error: 'offline' }, { status: 503 }));
  await click(turnOff);
  expect(localStorage.getItem(choiceKey)).toBe('off');
  cleanup();
  await mount();
  expect(sent.at(-1)?.connections).toEqual([]);
  expect(localStorage.getItem(choiceKey)).toBeNull();
});

it('refuses watches that have changed dates or lack a connection pin', () => {
  expect(checkedTrip(JSON.stringify(pair), [{ ...legs[0], connectionDep: now }, legs[1]])).toBeNull();
  expect(checkedTrip(JSON.stringify(pair), [{ ...legs[0], connectionDep: undefined }, legs[1]])).toBeNull();
  expect(checkedTrip('broken', legs)).toBeNull();
});

it('retries one conflicting update without sharing any other route', async () => {
  await mount();
  response.mockReturnValueOnce(Response.json({ error: 'Subscription changed' }, { status: 409 }));
  await click(turnOn);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(screen.getByText(/Connection alert on/)).toBeTruthy();
});

it('does not offer a push control without service worker support', async () => {
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  await mount();
  expect(screen.queryByRole('button')).toBeNull();
  expect(request).not.toHaveBeenCalled();
  expect(sent).toHaveLength(0);
});

it('drops local consent if browser permission is revoked, never resurrecting it on a later grant', async () => {
  await mount();
  await click(turnOn);
  Object.assign(Notification, { permission: 'denied' });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(localStorage.getItem(choiceKey)).toBe('off');
  Object.assign(Notification, { permission: 'granted' });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(sent.at(-1)?.connections).toEqual([]);
  expect(localStorage.getItem(choiceKey)).toBeNull();
});

it('keeps a standalone off switch when a reload has no flight times', async () => {
  localStorage.setItem(choiceKey, JSON.stringify(pair));
  await mount([]);
  expect(screen.getByText(/UA1215 → UA786/)).toBeTruthy();
  await click(turnOff);
  expect(sent.at(-1)?.connections).toEqual([]);
  expect(localStorage.getItem(choiceKey)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it('has one off switch with a matching card and one standalone retry on failed removal', async () => {
  await mount();
  await click(turnOn);
  expect(screen.getAllByRole('button', { name: turnOff })).toHaveLength(1);
  response.mockReturnValueOnce(Response.json({ error: 'offline' }, { status: 503 }));
  await click(turnOff);
  expect(screen.getAllByRole('button')).toHaveLength(1);
  await click('Retry turning off');
  expect(sent.at(-1)?.connections).toEqual([]);
  expect(screen.queryByRole('button', { name: 'Retry turning off' })).toBeNull();
  expect(screen.queryByText(/hasn’t confirmed/)).toBeNull();
  expect(screen.getByRole('button', { name: turnOn })).toBeTruthy();
});

function withArrival(schedule: string) {
  return { ...conn, inbound: { ...conn.inbound, td: { ...conn.inbound.td, arrival: { gate: {
    scheduled: schedule, estimated: new Date((pair.outbound.dep - 900) * 1000).toISOString(),
  } } } } };
}

it.each(['', 'invalid', new Date(pair.inbound.dep * 1000).toISOString(), new Date(pair.outbound.dep * 1000).toISOString()])(
  'offers no new alert for an unusable scheduled arrival (%s), but preserves removal', async (schedule) => {
    await mount([withArrival(schedule)]);
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    localStorage.setItem(choiceKey, JSON.stringify(pair));
    await mount([withArrival(schedule)]);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    await click(turnOff);
    expect(sent.at(-1)?.connections).toEqual([]);
  },
);

it('rejects scheduled gaps at the cap even when the live gap is short, but accepts one minute under', async () => {
  const outbound = { ...pair.outbound, dep: now + (MAX_CONNECTION_MINUTES + 120) * 60 };
  localStorage.setItem(watchKey, JSON.stringify([legs[0], { ...legs[1], ...outbound, connectionDep: outbound.dep }]));
  const connection = (gap: number) => ({
    ...withArrival(new Date((outbound.dep - gap * 60) * 1000).toISOString()),
    outbound: describeLeg(outbound),
  });
  await mount([connection(MAX_CONNECTION_MINUTES)]);
  expect(screen.queryByRole('button')).toBeNull();
  cleanup();
  await mount([connection(MAX_CONNECTION_MINUTES - 1)]);
  expect(screen.getByRole('button', { name: turnOn })).toBeTruthy();
});
