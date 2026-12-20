import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { parseFlightIdent } from '@/lib/flight-page.js';
import { MY_FLIGHTS_PLACEHOLDERS, parseQuickAdd } from '@/lib/my-flights.js';

const ROTATE_MS = 4000;
const FADE_MS = 300;

export function QuickAdd({
  onAddFlight,
  onOpenAircraft,
  showEmptyState,
}: {
  onAddFlight: (flight: string) => void;
  onOpenAircraft: (reg: string) => void;
  showEmptyState: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [fading, setFading] = useState(false);
  const [focused, setFocused] = useState(false);
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const parsed = parseQuickAdd(value);

  // Only the compact add box needs the rotating hint. The first-trip panel has a visible label.
  useEffect(() => {
    if (showEmptyState || focused || value) return;
    let fade: ReturnType<typeof setTimeout>;
    const timer = setInterval(() => {
      setFading(true);
      fade = setTimeout(() => {
        setIndex((i) => (i + 1) % (MY_FLIGHTS_PLACEHOLDERS as string[]).length);
        setFading(false);
      }, FADE_MS);
    }, ROTATE_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(fade);
    };
  }, [showEmptyState, focused, value]);

  function submit() {
    if (parsed?.kind === 'tail') {
      onOpenAircraft(parsed.reg);
    } else {
      const flight = parseFlightIdent(parsed?.flight);
      if (!flight) {
        setInvalid(true);
        inputRef.current?.focus();
        return;
      }
      onAddFlight(flight.ident);
    }
    setInvalid(false);
    setValue('');
  }

  const field = (
    <Input
      ref={inputRef}
      id="myflight-search"
      value={value}
      aria-label="Add a flight to track"
      autoCapitalize="characters"
      autoComplete="off"
      spellCheck={false}
      aria-invalid={invalid}
      aria-describedby={invalid ? 'myflight-error' : undefined}
      placeholder={showEmptyState ? 'UA 929' : MY_FLIGHTS_PLACEHOLDERS[index]}
      className={showEmptyState ? 'h-11 flex-1 bg-background px-3 font-mono' : `min-h-11 text-center font-mono transition-opacity duration-300 pointer-fine:md:min-h-10 ${
        fading ? 'opacity-40' : 'opacity-100'
      }`}
      onChange={(event) => {
        setValue(event.target.value);
        setInvalid(false);
      }}
      onFocus={() => { setFocused(true); setFading(false); }}
      onBlur={() => setFocused(false)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          submit();
        }
      }}
    />
  );

  const error = invalid && (
    <p id="myflight-error" role="alert" className="mt-2 text-xs text-destructive">
      Enter a United flight like UA 929 or a tail number like N37502.
    </p>
  );

  if (!showEmptyState) {
    return <div className="mx-auto max-w-xs">{field}{error}</div>;
  }

  return (
    <section id="myflight-empty" aria-labelledby="tracking-heading" className="min-w-0 rounded-xl border bg-card p-4 md:p-5">
      <h2 id="tracking-heading" className="text-lg font-semibold tracking-tight">Track a flight</h2>
      <p className="mt-1 text-sm text-muted-foreground">Enter a United flight or tail number.</p>
      <div className="mt-4 flex items-center gap-2">
        {field}
        <Button type="button" className="h-11 px-4" onClick={submit}>
          {parsed?.kind === 'tail' ? 'View tail' : 'Track'}
        </Button>
      </div>
      {error}
    </section>
  );
}
