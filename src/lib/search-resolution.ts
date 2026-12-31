import { track } from './track.js';

// One chain per palette opening. Nothing about the query is retained, even in memory.
type Miss = 'no_match' | 'partial_coverage' | 'no_coverage' | 'early_lookup';
type Result = 'started' | 'departure_selected' | 'live_selected' | 'schedule_selected' | 'history_link' | 'other_choice'
  | 'lookup_success' | 'lookup_previous' | 'lookup_empty' | 'lookup_paused' | 'lookup_error'
  | 'closed' | 'lookup_cancelled' | 'page_exit';

export function createSearchResolution(send = track) {
  let initial: Miss | undefined;
  let edited = false;
  let offered = false;
  let lookingUp = false;
  function report(result: Result) {
    if (initial) send('search_resolution', { initial, result, queryState: edited ? 'edited' : 'original' });
    if (result !== 'started') {
      initial = undefined;
      edited = offered = lookingUp = false;
    }
  }
  function start(reason: Miss) {
    if (initial) return;
    initial = reason;
    report('started');
  }
  return {
    signal(action: string) {
      if (action === 'lookup_available') offered = true;
      // The offer can predate a successful board preload for the same number.
      if (action === 'match_live' || action === 'match_schedule') offered = false;
      if (action === 'no_match' || action === 'partial_coverage' || action === 'no_coverage') start(action);
      if (!lookingUp) return;
      switch (action) {
        case 'lookup_success': case 'lookup_previous': case 'lookup_empty':
        case 'lookup_paused': case 'lookup_error': report(action);
      }
    },
    select(action: string) {
      if (action === 'choose_lookup' && offered) {
        start('early_lookup');
        lookingUp = true;
      } else if (action === 'choose_live') report('live_selected');
      else if (action === 'departure_selected') report('departure_selected');
      else if (action === 'choose_schedule') report('schedule_selected');
      else if (action === 'flight_page') report('history_link');
      else report('other_choice');
    },
    end(reason: 'edit' | 'close' | 'lookup_closed' | 'exit') {
      if (reason === 'exit') report('page_exit');
      else if (lookingUp) {
        // The palette closes when it hands off to the lookup dialog.
        if (reason === 'lookup_closed') report('lookup_cancelled');
      } else if (reason === 'edit') {
        if (initial) edited = true;
        offered = false;
      } else if (reason === 'close') report('closed');
    },
  };
}

let active: ReturnType<typeof createSearchResolution> | undefined;
export function observeSearchResolution(win: Window) {
  active = createSearchResolution();
  const exit = () => endSearchAttempt('exit');
  win.addEventListener('pagehide', exit);
  return () => {
    win.removeEventListener('pagehide', exit);
    active = undefined;
  };
}
export function searchSignal(action: string) { active?.signal(action); }
export function searchChoice(action: string) { active?.select(action); }
export function endSearchAttempt(reason: 'edit' | 'close' | 'lookup_closed' | 'exit') {
  active?.end(reason);
}
