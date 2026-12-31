import { useEffect, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { CommandItem } from '@/components/ui/command';
import { departureChoices } from '@/lib/departure-choices';
import { FLIGHT_IDENT_RE } from '@/lib/flight-page.js';
import { searchChoice } from '@/lib/search-resolution';
import { track } from '@/lib/track.js';

// Mounted with the flight number as key. Only a deliberate press reads
// the public archive, never an input change or a paid lookup.
export function DepartureChoices({ ident, palette = false }: { ident: string; palette?: boolean }) {
  const [rows, setRows] = useState<ReturnType<typeof departureChoices> | null>(null);
  const [state, setState] = useState<'idle'|'loading'|'failed'|'ready'>('idle');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);
  const source = palette ? 'search' : 'previous';
  async function load() {
    if (pending.current || !FLIGHT_IDENT_RE.test(ident)) return;
    const request = new AbortController();
    pending.current = request;
    const timeout = setTimeout(() => request.abort(), 8000);
    setState('loading');
    track('departure_picker', { source, action: 'open' });
    try {
      const response = await fetch('/api/flight?ident=' + ident, { signal: request.signal });
      if (!response.ok) throw Error();
      const body = await response.json();
      if (body?.status === 'unavailable' || body?.ident !== ident) throw Error();
      const choices = departureChoices(ident, body);
      if (request.signal.aborted) throw Error();
      setRows(choices);
      setState('ready');
      track('departure_picker', { source, action: choices.length ? 'available' : 'empty' });
    } catch {
      if (pending.current === request) {
        setState('failed');
        track('departure_picker', { source, action: 'error' });
      }
    } finally {
      clearTimeout(timeout);
      pending.current = null;
    }
  }
  const label = state === 'loading' ? 'Checking departures…' : state === 'failed'
    ? 'Dates unavailable · Try again' : 'Choose a departure date';
  const style = 'flex min-h-11 w-full items-center gap-2 text-left text-sm text-primary';
  const select = () => track('departure_picker', { source, action: 'select' });
  if (!rows) return palette ? (
    <CommandItem value="departure-dates" className="min-h-11" onSelect={load}>
      <CalendarDays aria-hidden="true" /><span role="status">{label}</span>
    </CommandItem>
  ) : <button type="button" className={style} onClick={load} disabled={state === 'loading'}>{label}</button>;
  return <>
    <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
      {rows.length ? 'Scheduled departures · local time at origin' : 'No dated departures found. Check your ticket or United for the schedule.'}
    </p>
    {rows.map(row => {
      const content = <><span className="font-mono whitespace-nowrap">{row.route}</span>
        <span className="ml-auto text-right text-xs">{row.label}</span></>;
      return palette ? <CommandItem key={row.href} value={row.href} className="min-h-11" onSelect={() => {
        searchChoice('departure_selected');
        select();
        window.location.assign(row.href);
      }}>{content}</CommandItem> : <a key={row.href} className={style} href={row.href} onClick={select}>{content}</a>;
    })}
  </>;
}
