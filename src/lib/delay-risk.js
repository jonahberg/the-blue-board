import { useArrivalDelay } from './schedule-plausibility.js';
import { programWindowRelation } from './faa-program-window.js';
import { withoutRoutineClosures } from './ops-health.js';

export const HUB_RISK_PROFILES = {
  EWR: { base: 6, name: 'EWR congestion baseline' },
  ORD: { base: 4, name: 'ORD volume baseline' },
  SFO: { base: 4, name: 'SFO fog/runway risk' },
  IAH: { base: 3, name: 'IAH weather exposure' },
  DEN: { base: 3, name: 'DEN altitude/wind risk' },
  LAX: { base: 2, name: 'LAX ATC congestion' },
  IAD: { base: 2, name: 'IAD weather exposure' },
  NRT: { base: 1, name: 'NRT international ops' },
  GUM: { base: 1, name: 'GUM baseline' },
};

export const HUB_COORDINATES = {
  ORD: { lat: 41.974, lon: -87.907 },
  DEN: { lat: 39.856, lon: -104.674 },
  IAH: { lat: 29.99, lon: -95.336 },
  EWR: { lat: 40.693, lon: -74.169 },
  SFO: { lat: 37.621, lon: -122.379 },
  IAD: { lat: 38.953, lon: -77.456 },
  LAX: { lat: 33.942, lon: -118.408 },
  NRT: { lat: 35.764, lon: 140.386 },
  GUM: { lat: 13.484, lon: 144.797 },
};

// Exported because the AI delay-explanation dialog colours its header badge by LABEL
// (it is handed a context, not a score) and must agree with the badge the visitor
// clicked. One table, two readers — never two tables.
export const RISK_BANDS = [
  { min: 75, label: 'V.HIGH', color: '#dc2626' },
  { min: 50, label: 'HIGH', color: '#ef4444' },
  { min: 25, label: 'MOD', color: '#eab308' },
  { min: 0, label: 'LOW', color: '#22c55e' },
];

function toMillis(value) {
  if (!value && value !== 0) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return value > 1e12 ? value : value * 1000;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function parseDelayNumber(value) {
  if (!value) return 0;
  const matches = String(value).match(/\d+/g);
  if (!matches || !matches.length) return 0;
  return Math.max(...matches.map(Number));
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const earthRadiusKm = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * Math.PI / 180)
    * Math.cos(lat2 * Math.PI / 180)
    * Math.sin(dLon / 2) ** 2;
  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getLocalHour(timeZone, baseTime, nowMs) {
  const sourceMs = toMillis(baseTime) ?? nowMs;
  try {
    const hourStr = new Date(sourceMs).toLocaleTimeString('en-US', {
      timeZone: timeZone || 'America/Chicago',
      hour12: false,
      hour: 'numeric',
    });
    const hour = parseInt(hourStr, 10);
    // Some Node/ICU builds emit hour="24" for local midnight in en-US + hour12:false;
    // left unguarded it crosses the >=19 late-evening threshold. Normalize to 0, matching hubTz.js.
    return hour === 24 ? 0 : hour;
  } catch {
    return new Date(nowMs).getHours();
  }
}

function createState() {
  return {
    score: 0,
    components: [],
    factors: new Map(),
  };
}

function addPoints(state, id, points, factor) {
  if (!points) return;
  state.score += points;
  state.components.push({ id, points, factor: factor || '' });
  if (factor) {
    const current = state.factors.get(factor) || 0;
    state.factors.set(factor, Math.max(current, points));
  }
}

function collectWeatherSignals(state, airportCode, weather, role) {
  if (!airportCode || !weather) return;

  const isOrigin = role === 'origin';
  const levelFactor = weather.level === 'severe'
    ? (isOrigin ? 8 : 5)
    : weather.level === 'warning'
      ? (isOrigin ? 5 : 3)
      : weather.level === 'caution'
        ? (isOrigin ? 2 : 1)
        : 0;

  if (levelFactor && !weather.hasThunderstorms && !weather.hasFreezingPrecip && !weather.hasSnow) {
    addPoints(
      state,
      `${role}-weather-level`,
      levelFactor,
      `${airportCode} weather: ${(weather.reasons || []).join(', ') || weather.level}`
    );
  } else {
    addPoints(state, `${role}-weather-level`, levelFactor);
  }

  if (weather.hasThunderstorms) {
    addPoints(state, `${role}-weather-ts`, isOrigin ? 8 : 5, `${airportCode} thunderstorms${isOrigin ? '' : ' (arrival)'}`);
  }
  if (weather.hasFreezingPrecip) {
    addPoints(state, `${role}-weather-fz`, isOrigin ? 6 : 3, `${airportCode} freezing precipitation`);
  }
  if (weather.hasSnow) {
    addPoints(state, `${role}-weather-snow`, isOrigin ? 4 : 2, `${airportCode} snow`);
  }
  if (weather.gustKt >= 40) {
    addPoints(state, `${role}-weather-gust`, isOrigin ? 5 : 3, `${airportCode} gusts ${weather.gustKt}kt`);
  } else if (weather.gustKt >= 30) {
    addPoints(state, `${role}-weather-gust`, isOrigin ? 3 : 2, `${airportCode} gusts ${weather.gustKt}kt`);
  }

  if (weather.fltCat === 'LIFR') {
    let points = isOrigin ? 10 : 5;
    let factor = `${airportCode} LIFR${isOrigin ? ' conditions' : ' (arrival impact)'}`;
    if (airportCode === 'SFO') {
      points = isOrigin ? 14 : 8;
      factor = `${airportCode} LIFR - single-stream runway ops`;
    } else if (airportCode === 'EWR') {
      points = isOrigin ? 12 : 7;
      factor = `${airportCode} LIFR - runway restrictions`;
    }
    addPoints(state, `${role}-weather-lifr`, points, factor);
  } else if (weather.fltCat === 'IFR') {
    let points = isOrigin ? 5 : 3;
    let factor = `${airportCode} IFR${isOrigin ? ' conditions' : ' (arrival impact)'}`;
    if (airportCode === 'SFO') {
      points = isOrigin ? 8 : 5;
      factor = `${airportCode} IFR - reduced runway capacity`;
    } else if (airportCode === 'EWR') {
      points = isOrigin ? 7 : 4;
      factor = `${airportCode} IFR - runway config restrictions`;
    }
    addPoints(state, `${role}-weather-ifr`, points, factor);
  }

  if ((weather.hasFreezingPrecip || weather.hasSnow) && weather.tempC !== null && weather.tempC <= 2) {
    let points = 6;
    let factor = `De-icing required (${weather.tempC}C)`;
    if (weather.tempC <= -5) {
      points = 10;
      factor = `Extended de-icing queue (${weather.tempC}C)`;
    }
    addPoints(state, `${role}-weather-deice`, points, factor);
  }
}

/**
 * The figures for one kind of FAA action: that program's own entry when the record lists programs
 * (the airport-level avgDelay/minDelay/maxDelay are the worst across ALL its programs, so a ground
 * delay program would otherwise borrow a departure delay's average), else the flat fields.
 */
function faaProgramFigures(faa, type) {
  const program = Array.isArray(faa.programs) ? faa.programs.find((p) => p && p.type === type) : null;
  const source = program || faa;
  return {
    avg: parseDelayNumber(source.avgDelay),
    min: parseDelayNumber(source.minDelay),
    max: parseDelayNumber(source.maxDelay),
  };
}

/** The largest of one FAA action's own figures (faaProgramFigures: the flat fields when it has no entry). */
function faaProgramSeverity(faa, type) {
  const { avg, min, max } = faaProgramFigures(faa, type);
  return Math.max(avg, min, max);
}

/**
 * One FAA action's entry, from the same list the delay explanation's facts read
 * (delay-explain-facts.js faaPrograms): `programs`, else the legacy `delays`. The two must find the
 * same program end, or the score and the explanation could disagree about whether it covers a flight.
 */
function faaProgramEntry(faa, type) {
  const list = Array.isArray(faa.programs) && faa.programs.length ? faa.programs : Array.isArray(faa.delays) ? faa.delays : [];
  return list.find((p) => p && p.type === type) || null;
}

/** Epoch seconds, or null (toMillis reads seconds, milliseconds, ISO strings and Dates). */
function toEpochSeconds(value) {
  const ms = toMillis(value);
  return ms && ms > 0 ? Math.floor(ms / 1000) : null;
}

const PROGRAM_TIME_MAX_DISTANCE_MS = 3 * 86400e3;

/**
 * A program's end in epoch seconds, or null when it is unreadable or more than three days from now.
 * The explanation's sheet drops such a time too (delay-explain-facts.js timeValue); without the same
 * rule an FAA clock time such as "2345", which Date.parse reads as the year 2345, would be a program
 * end here and no end there.
 */
function programTimeSec(value, nowMs) {
  const ms = toMillis(value);
  if (!ms || ms <= 0 || Math.abs(ms - nowMs) > PROGRAM_TIME_MAX_DISTANCE_MS) return null;
  return Math.floor(ms / 1000);
}

/**
 * The `-faa-gdp` part. A ground delay program "at X" holds flights due to LAND at X at their departure
 * gates until its scheduled end; it does not hold departures from X.
 *
 * Measured Dec 2 2026 on the prediction log (hub departures, Nov 10 to Dec 1 2026, against real gate
 * departures; 17% of ordinary flights left 30+ min late). For a destination program, flights due to land
 * before its scheduled end, by the program's OWN average hold: under 45 min about 25% left 30+ late; 45
 * to 89 min, 58% to 79%; 90 min and over, 82% to 88% (more than three quarters of those 60+ late).
 * Flights due to land more than an hour after the scheduled end: 16% to 20%, the baseline. Until then the
 * part was 12 to 20 points whatever the window, with its steps taken from the airport's worst listed
 * figure (PHX on Dec 2: 587 min, on a program averaging 43).
 *
 * Only the program's END is read, never its listed START (Dec 2 2026). The feed gave the Phoenix
 * program a start of 19:00Z, yet flights due to land at PHX before 19:00Z left 48, 66, 71 and 117 min
 * late from four origins, and the ops briefs carried the same program with real figures from 13:30Z: the
 * start moved with a revision of a program already holding flights, and one snapshot cannot tell a
 * revision from a first start. Telling a held flight it is not held is the harmful way to be wrong, and
 * the log measured "lands before the scheduled end" only. The origin side has no window rule at all.
 *
 * The figure is the program's own average, else (none listed) the airport's worst flat figure, as
 * before. An unknown arrival time or end always takes the plain weights (12 or 16, +4 at 45, +8 at
 * 90), never the 4-point case.
 *
 * @param {object} state
 * @param {string} airportCode
 * @param {object} faa
 * @param {'origin'|'destination'} role
 * @param {number} fallbackFigure  the largest of the airport's flat avg, min and max.
 * @param {string} upTo  the "(up to Nm)" label tail for a program with no average.
 * @param {{at?: number|null, nowMs: number}} timing  `at`: this flight's scheduled arrival, epoch
 *   seconds, null when unknown (read on the destination side only).
 */
function collectGroundDelaySignal(state, airportCode, faa, role, fallbackFigure, upTo, { at = null, nowMs }) {
  const id = `${role}-faa-gdp`;
  const name = `Ground delay program at ${airportCode}`;
  const { avg } = faaProgramFigures(faa, 'ground_delay');
  const figure = avg || fallbackFigure;
  const plain = (base) => base + (figure >= 90 ? 8 : figure >= 45 ? 4 : 0);
  const typical = `${name}${avg ? ` (avg ${avg}m)` : upTo}`;

  if (role === 'origin') {
    addPoints(state, id, plain(16), typical);
    return;
  }
  const entry = faaProgramEntry(faa, 'ground_delay');
  const { relation, minutesAfterEnd } = programWindowRelation({ end: programTimeSec(entry?.endTime, nowMs), at });
  if (relation === 'after-end') {
    if (minutesAfterEnd > 60) addPoints(state, id, 4, `${name} (ends before this flight lands)`);
    else addPoints(state, id, plain(12), `${name} (ends just before this flight lands)`);
  } else if (relation === 'inside' && avg >= 90) {
    addPoints(state, id, 50, typical);
  } else if (relation === 'inside' && avg >= 45) {
    addPoints(state, id, 38, typical);
  } else if (relation === 'inside' && avg > 0) {
    addPoints(state, id, 12, typical);
  } else {
    // An unknown arrival time or end, or a program the flight lands inside that lists no average.
    addPoints(state, id, plain(12), typical);
  }
}

/**
 * @param {object} state
 * @param {string} airportCode
 * @param {object} faa
 * @param {'origin'|'destination'} role
 * @param {{at?: number|null, nowMs: number}} timing  see collectGroundDelaySignal (`at` is the
 *   destination's scheduled arrival; the origin passes none).
 */
function collectFaaSignals(state, airportCode, faa, role, timing) {
  if (!airportCode || !faa) return;

  // parseDelayNumber handles both numeric (from JSON) and string (from XML fallback) inputs
  const severityWindow = Math.max(
    parseDelayNumber(faa.avgDelay),
    parseDelayNumber(faa.minDelay),
    parseDelayNumber(faa.maxDelay)
  );
  // The label a reader sees leads with the typical figure, never the worst one (Dec 2 2026): a
  // program the FAA listed as "avg 43 min, max 9 h 47 min" read "(up to 587m)". severityWindow is
  // also the fallback figure for a ground delay program that lists no average of its own.
  const upTo = severityWindow ? ` (up to ${severityWindow}m)` : '';
  const rangeLabel = (type) => {
    const { min, max } = faaProgramFigures(faa, type);
    return min && max && min < max ? ` (${min}-${max}m)` : upTo;
  };

  if (faa.closure) {
    addPoints(state, `${role}-faa-closure`, role === 'origin' ? 35 : 25, `Airport closed at ${airportCode}`);
    return;
  }
  if (faa.groundStop) {
    // A ground stop "at X" holds flights BOUND FOR X at their gates; departures from X are hit only
    // through late inbound aircraft. Measured Dec 2 2026 on the prediction log (hub departures, Nov 10
    // to Dec 1, against real gate departures; 17% of ordinary flights left 30+ min late): with a
    // destination ground stop among the top three parts 58% left 30+ min late (149 flights, 19 days,
    // 19 airports), with an origin one 41% (442 flights, 12 days, 4 airports), yet the origin one
    // scored higher (30 against 20). The log could not size an end-time rule, so there is none.
    addPoints(state, `${role}-faa-gs`, role === 'origin' ? 25 : 35, `Ground stop at ${airportCode}`);
    // Probability of extension signal (ground stops only)
    const ext = faa.probabilityOfExtension || (faa.programs && faa.programs.find(p => p.type === 'ground_stop')?.probabilityOfExtension);
    if (ext === 'HIGH') addPoints(state, `${role}-faa-gs-ext`, 5, `GS extension likely at ${airportCode}`);
    else if (ext === 'MEDIUM') addPoints(state, `${role}-faa-gs-ext`, 3, `GS extension possible at ${airportCode}`);
    return;
  }
  if (faa.groundDelay) {
    collectGroundDelaySignal(state, airportCode, faa, role, severityWindow, upTo, timing);
    return;
  }
  // Departure delays at the DESTINATION score nothing: they slow flights leaving it, not this flight
  // landing there. Measured Dec 2 2026 on the prediction log: 21% of those flights left 30+ min late
  // against the 17% baseline (435 flights, 25 airports). They no longer stop the arrival-delay check
  // below either; a destination with both used to score only its departure delays.
  // The step bumps on departure and arrival delays read that action's own figures (Dec 2 2026), the
  // flat fields only when the record lists no entry for it: the flat fields are the airport's worst
  // across ALL its programs, so departure delays at PHX were stepped on its ground delay program's 587.
  if (faa.departureDelay && role === 'origin') {
    const figure = faaProgramSeverity(faa, 'departure_delay');
    let points = 10;
    if (figure >= 90) points += 5;
    else if (figure >= 45) points += 3;
    addPoints(state, `${role}-faa-dep`, points, `Departure delays at ${airportCode}${rangeLabel('departure_delay')}`);
    return;
  }
  if (faa.arrivalDelay) {
    let points = role === 'origin' ? 6 : 8;
    if (faaProgramSeverity(faa, 'arrival_delay') >= 90) points += 3;
    addPoints(state, `${role}-faa-arr`, points, `Arrival delays at ${airportCode}${rangeLabel('arrival_delay')}`);
  }

  // The "reduced arrival rate" part (an arrival rate under 25 an hour) was removed Dec 2 2026: on the
  // prediction log 163 of its 165 firings were San Diego, whose normal rate is 24 an hour, and those
  // flights ran at the baseline; the origin version never fired. `runwayConfig` stays in the feed.
}

function collectPlannedTmiSignals(state, airportCode, plannedTmis, role) {
  if (!airportCode || !Array.isArray(plannedTmis) || !plannedTmis.length) return;
  for (const tmi of plannedTmis) {
    if (tmi.type !== 'terminal') continue;
    if (!tmi.affectedAirports || !tmi.affectedAirports.includes(airportCode)) continue;
    const event = (tmi.event || '').toUpperCase();
    if (event.includes('GS') || event.includes('GROUND STOP')) {
      addPoints(state, `${role}-planned-gs`, 3, `Planned ground stop at ${airportCode} (${tmi.time || 'later'})`);
    } else if (event.includes('GDP') || event.includes('GROUND DELAY')) {
      addPoints(state, `${role}-planned-gdp`, 2, `Planned ground delay at ${airportCode} (${tmi.time || 'later'})`);
    }
  }
}

function collectOtpSignal(state, airportCode, otp) {
  if (otp === undefined || otp === null) return;
  if (otp < 40) addPoints(state, 'origin-otp', 12, `${airportCode} OTP ${otp}% - severe disruptions`);
  else if (otp < 55) addPoints(state, 'origin-otp', 8, `${airportCode} OTP ${otp}%`);
  else if (otp < 70) addPoints(state, 'origin-otp', 4, `${airportCode} OTP ${otp}%`);
  else if (otp < 80) addPoints(state, 'origin-otp', 2);
}

function collectTimeOfDaySignal(state, timeZone, scheduledTime, nowMs) {
  const hour = getLocalHour(timeZone, scheduledTime, nowMs);
  if (hour >= 19) addPoints(state, 'time-of-day', 8, 'Late evening - high cascade risk');
  else if (hour >= 16) addPoints(state, 'time-of-day', 5, 'Evening - cascade risk');
  else if (hour >= 13) addPoints(state, 'time-of-day', 2, 'Afternoon - moderate cascade');
}

function collectInboundSignals(state, input) {
  const {
    originHub,
    scheduledDepartureTime,
    nowMs,
    inboundFlight,
    originCoordinates,
  } = input;

  const scheduledMs = toMillis(scheduledDepartureTime);
  if (!originHub || !scheduledMs) return;

  if (inboundFlight) {
    const depTime = scheduledMs;
    const hubCoords = originCoordinates || HUB_COORDINATES[originHub];
    const hasPosition = hubCoords
      && inboundFlight.lat
      && inboundFlight.lon
      && inboundFlight.spd > 0;

    if (hasPosition) {
      const distKm = haversineKm(inboundFlight.lat, inboundFlight.lon, hubCoords.lat, hubCoords.lon);
      const speedKmH = inboundFlight.spd * 3.6;
      const etaMin = speedKmH > 0 ? (distKm / speedKmH) * 60 + 15 : null;
      if (etaMin !== null) {
        const estArrivalMs = nowMs + etaMin * 60000;
        const isWidebody = /^(B76|B77|B78|A35|A33|A38)/.test(inboundFlight.acType || '');
        const minTurnaround = isWidebody ? 75 : 45;
        const turnaroundBuffer = (depTime - estArrivalMs) / 60000 - minTurnaround;
        if (turnaroundBuffer < 0) {
          addPoints(
            state,
            'inbound-turn',
            28,
            `Tight inbound turn (about ${Math.round(etaMin)}m to arrival, ${minTurnaround}m assumed for turnaround)`
          );
        } else if (turnaroundBuffer < 15) {
          addPoints(state, 'inbound-turn', 20, `Inbound aircraft - very tight turnaround (${Math.round(turnaroundBuffer)}m buffer)`);
        } else if (turnaroundBuffer < 30) {
          addPoints(state, 'inbound-turn', 12, `Inbound aircraft - tight turnaround (${Math.round(turnaroundBuffer)}m buffer)`);
        } else if (turnaroundBuffer < 60) {
          addPoints(state, 'inbound-turn', 4, 'Inbound aircraft en route');
        }
      }
    } else {
      const minutesToDeparture = (depTime - nowMs) / 60000;
      if (minutesToDeparture < 45) addPoints(state, 'inbound-turn', 22, 'Inbound aircraft still airborne - very tight turnaround');
      else if (minutesToDeparture < 75) addPoints(state, 'inbound-turn', 12, 'Inbound aircraft still en route');
      else if (minutesToDeparture < 120) addPoints(state, 'inbound-turn', 6, 'Inbound aircraft in flight');
    }

    if (inboundFlight.originWeatherLevel === 'severe' || inboundFlight.originWeatherLevel === 'warning') {
      addPoints(state, 'inbound-origin-weather', 4, `Inbound from ${inboundFlight.origin} (${inboundFlight.originWeatherLevel} weather)`);
    }
    if (inboundFlight.originFaaGroundStop || inboundFlight.originFaaGroundDelay) {
      addPoints(
        state,
        'inbound-origin-faa',
        4,
        `Inbound from ${inboundFlight.origin} (${inboundFlight.originFaaGroundStop ? 'ground stop' : 'GDP'})`
      );
    }

    if (inboundFlight.alt > 8000 && inboundFlight.vr >= -0.5) {
      const minutesToDeparture = (depTime - nowMs) / 60000;
      if (minutesToDeparture < 90) {
        addPoints(state, 'inbound-cruise', 3, 'Inbound still at cruise altitude');
      }
    }
  }

  // The "aircraft running late all day" (journey-propagation) signal was removed Sep 2026 (audit
  // F134): it scored per-segment departure delay from /api/aircraft-history, but that endpoint is
  // FR24 flight-summary/light, which carries no scheduled times — every production segment has
  // delayMin: null, so the signal could never fire and its tests described behaviour nobody got.
}

function collectIropsSignals(state, airportCode, irops, role) {
  if (!airportCode || !irops) return;
  if (irops.cancellationRate >= 15) {
    addPoints(
      state,
      `${role}-irops-cancel`,
      role === 'origin' ? 12 : 7,
      `${airportCode} ${irops.cancellationRate}% cancellation rate${role === 'destination' ? ' (arrival disruptions)' : ''}`
    );
  } else if (irops.cancellationRate >= 8) {
    addPoints(
      state,
      `${role}-irops-cancel`,
      role === 'origin' ? 7 : 4,
      `${airportCode} elevated cancellations (${irops.cancellationRate}%)${role === 'destination' ? ' (arrival)' : ''}`
    );
  } else if (role === 'origin' && irops.cancellationRate >= 3) {
    addPoints(state, `${role}-irops-cancel`, 3, `${airportCode} some cancellations`);
  }

  if (irops.delayed60Rate >= 20) {
    addPoints(
      state,
      `${role}-irops-delay`,
      role === 'origin' ? 4 : 2,
      `${airportCode} high 60min+ delay rate${role === 'destination' ? ' (arrival holds likely)' : ''}`
    );
  }
}

function collectCompoundSignal(state, input) {
  let severeSignals = 0;
  if (input.originFaa && (input.originFaa.groundStop || input.originFaa.closure)) severeSignals++;
  if (input.destinationFaa && (input.destinationFaa.groundStop || input.destinationFaa.closure)) severeSignals++;
  if (input.originWeather && input.originWeather.level === 'severe') severeSignals++;
  if (input.destinationWeather && input.destinationWeather.level === 'severe') severeSignals++;
  if (input.originIrops && input.originIrops.cancellationRate >= 15) severeSignals++;

  if (severeSignals >= 3) {
    addPoints(state, 'compound-severe', Math.min(severeSignals * 4, 12), 'Multiple severe disruptions compounding');
  }
}

function finalize(state) {
  const score = Math.min(Math.round(state.score), 100);
  const band = RISK_BANDS.find((entry) => score >= entry.min) || RISK_BANDS[RISK_BANDS.length - 1];
  const factors = Array.from(state.factors.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([factor]) => factor);

  return {
    score,
    label: band.label,
    color: band.color,
    factors,
    components: state.components.sort((a, b) => b.points - a.points),
  };
}

/**
 * The model's time inputs for one schedule row, pairing like with like.
 *
 * A delay is a time minus the scheduled time OF THE SAME EVENT. AeroDataBox usually sends an
 * arrival estimate long before it sends a departure one (every tomorrow row, and most of
 * today's later rows), and the old `estimated.departure || estimated.arrival` fallback then
 * measured the ARRIVAL estimate against the scheduled DEPARTURE: the "delay" was the block
 * time. Oct 7 2026, a reader: tomorrow's on-time UA934 EWR→LHR (08:20 → 20:40 BST) read
 * "Already 440min delayed", HIGH 59/100; on Oct 28 830 rows across the 20 hub boards carried
 * a delay like it.
 *
 * @param {object} flight  a provider schedule row.
 * @returns {{scheduledTime: number|string, comparisonTime: number|string, delayBaseTime: number|string,
 *   scheduledArrivalTime: number|string, delayBasis: 'departure'|'arrival'|''}}
 *   `scheduledTime` stays the departure (time-of-day and inbound read it); `delayBaseTime` is
 *   the scheduled time `comparisonTime` is measured against, and `delayBasis` names that event.
 *   `scheduledArrivalTime` is the row's scheduled arrival (a destination ground delay program's
 *   window is read against it). Empty strings when absent.
 */
export function riskTimesForRow(flight) {
  const t = flight?.time || {};
  const schedDep = t.scheduled?.departure || '';
  const schedArr = t.scheduled?.arrival || '';
  const scheduledTime = schedDep || schedArr;
  const base = { scheduledTime, scheduledArrivalTime: schedArr };
  const dep = t.real?.departure || t.estimated?.departure || '';
  if (!t.real?.departure && !t.real?.arrival && useArrivalDelay(toEpochSeconds(schedDep), toEpochSeconds(dep),
      toEpochSeconds(schedArr), toEpochSeconds(t.estimated?.arrival))) {
    return { ...base, comparisonTime: t.estimated.arrival, delayBaseTime: schedArr, delayBasis: 'arrival' };
  }
  if (schedDep && dep) return { ...base, comparisonTime: dep, delayBaseTime: schedDep, delayBasis: 'departure' };
  const arr = t.real?.arrival || t.estimated?.arrival || '';
  if (schedArr && arr) return { ...base, comparisonTime: arr, delayBaseTime: schedArr, delayBasis: 'arrival' };
  return { ...base, comparisonTime: '', delayBaseTime: '', delayBasis: '' };
}

/** How far ahead a departure on a later hub-local day may still be scored on live conditions. */
export const LIVE_CONDITIONS_HORIZON_MS = 6 * 3600e3;

function hubDayKey(ms, timeZone) {
  try {
    return new Date(ms).toLocaleDateString('en-CA', { timeZone: timeZone || 'America/Chicago' });
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

/**
 * Do the hub's conditions RIGHT NOW say anything about this departure?
 *
 * FAA programs, the METAR, today's on-time rate and cancellations, the NAS plan and the inbound
 * aircraft all describe the operation in progress. Tomorrow morning's flight is not in it: the
 * same Oct 7 report scored tomorrow's 08:20 UA934 on that evening's planned ground stop, and
 * every tomorrow row read MOD on that evening's departure delays. A departure on a later
 * hub-local day is scored on live conditions only when it is within LIVE_CONDITIONS_HORIZON_MS
 * (a 00:30 red-eye seen at 23:00 is still tonight's operation).
 *
 * @param {number|string|Date} scheduledTime
 * @param {number} nowMs
 * @param {string} timeZone  the departure hub's zone.
 * @returns {boolean} true when unknown — the old behaviour, never a silent drop.
 */
export function liveConditionsApply(scheduledTime, nowMs, timeZone) {
  const scheduledMs = toMillis(scheduledTime);
  if (!scheduledMs) return true;
  if (scheduledMs - nowMs <= LIVE_CONDITIONS_HORIZON_MS) return true;
  return hubDayKey(scheduledMs, timeZone) <= hubDayKey(nowMs, timeZone);
}

/**
 * The delay-risk score for one flight, 0 to 100, with the parts that made it.
 *
 * Every input is optional. The time inputs, as riskTimesForRow gives them for a schedule row:
 *  - `scheduledTime`: the scheduled departure (else the scheduled arrival);
 *  - `comparisonTime` / `delayBaseTime`: a posted time and the scheduled time of the same event;
 *  - `delayBasis`: 'departure' or 'arrival', which event that posted delay was measured on;
 *  - `scheduledArrivalTime`: the scheduled arrival, read against a destination ground delay
 *    program's scheduled end (its listed start is never read; see collectGroundDelaySignal);
 *  - `timesDescribeOtherLeg`: true when the times belong to another leg of the same flight number
 *    (a My Flights card, delay-explain-inputs.js myFlightRiskTimes). No program end is then read
 *    against them.
 *
 * @param {Record<string, any>} input
 */
export function computeDelayRiskModel(input) {
  const state = createState();
  const nowMs = input.nowMs || Date.now();
  const scheduledMs = toMillis(input.scheduledTime);
  // `delayBaseTime` is the scheduled time of the event `comparisonTime` belongs to
  // (riskTimesForRow); absent, the comparison is against the departure, as before.
  const delayBaseMs = toMillis(input.delayBaseTime) || scheduledMs;
  const comparisonMs = toMillis(input.comparisonTime);

  if (delayBaseMs && comparisonMs && comparisonMs > delayBaseMs && input.delayBasis === 'arrival') {
    // A delay measured on the ARRIVAL estimate (no departure estimate yet) is not a posted departure
    // delay: it is labelled as what it is and capped at 30. A judgment call, not a measurement (Dec 2
    // 2026): the prediction log does not record the basis, and on Dec 2 2026 four of eleven posted
    // delays were arrival-only, one of them a 644-minute figure that vanished 30 minutes later.
    const delayMin = Math.max(0, Math.round((comparisonMs - delayBaseMs) / 60000));
    if (delayMin >= 30) addPoints(state, 'actual-delay', 30, `Arrival estimate ${delayMin}min late`);
    else if (delayMin >= 15) addPoints(state, 'actual-delay', 15, `Arrival estimate ${delayMin}min late`);
  } else if (delayBaseMs && comparisonMs && comparisonMs > delayBaseMs) {
    const delayMin = Math.max(0, Math.round((comparisonMs - delayBaseMs) / 60000));
    if (delayMin >= 120) addPoints(state, 'actual-delay', 50, `Already ${delayMin}min delayed`);
    else if (delayMin >= 60) addPoints(state, 'actual-delay', 40, `Already ${delayMin}min delayed`);
    else if (delayMin >= 30) addPoints(state, 'actual-delay', 30, `${delayMin}min delay`);
    else if (delayMin >= 15) addPoints(state, 'actual-delay', 15, `${delayMin}min delay`);
  }

  if (!liveConditionsApply(input.scheduledTime, nowMs, input.timeZone)) {
    // A later day's flight: only what is known about IT — a published delay, the hub's
    // structural baseline, its own time of day.
    collectTimeOfDaySignal(state, input.timeZone, input.scheduledTime, nowMs);
    const laterHubProfile = input.hubProfile || HUB_RISK_PROFILES[input.originHub];
    if (laterHubProfile && laterHubProfile.base > 0) {
      addPoints(state, 'hub-profile', laterHubProfile.base, laterHubProfile.base >= 4 ? laterHubProfile.name : '');
    }
    return finalize(state);
  }

  // Whether this flight lands before or after the destination's ground delay program ends
  // (faa-program-window.js), by its scheduled arrival.
  const ownTimes = input.timesDescribeOtherLeg !== true;
  // Routine FAA closure notices (closed to general aviation, nightly windows, a single runway) are
  // screened out here with the same screen the hub strip, the network status, the ticker and the brief
  // use (ops-health.js withoutRoutineClosures, Dec 2 2026); the closure weights are unchanged. On the
  // prediction log (Nov 10 to Dec 1 2026) 241 destination-closure predictions scored about 40 and ran
  // at the baseline: 18% left 30+ min late, against 17% for ordinary flights.
  const originFaa = withoutRoutineClosures(input.originFaa);
  const destinationFaa = withoutRoutineClosures(input.destinationFaa);
  collectFaaSignals(state, input.originHub, originFaa, 'origin', { nowMs });
  collectFaaSignals(state, input.destinationHub, destinationFaa, 'destination', {
    nowMs,
    at: ownTimes ? toEpochSeconds(input.scheduledArrivalTime) : null,
  });
  collectWeatherSignals(state, input.originHub, input.originWeather, 'origin');
  collectWeatherSignals(state, input.destinationHub, input.destinationWeather, 'destination');
  collectOtpSignal(state, input.originHub, input.originOtp);
  collectTimeOfDaySignal(state, input.timeZone, input.scheduledTime, nowMs);
  collectInboundSignals(state, {
    originHub: input.originHub,
    scheduledDepartureTime: input.scheduledTime,
    nowMs,
    inboundFlight: input.inboundFlight,
    originCoordinates: input.originCoordinates,
  });

  const hubProfile = input.hubProfile || HUB_RISK_PROFILES[input.originHub];
  if (hubProfile && hubProfile.base > 0) {
    addPoints(state, 'hub-profile', hubProfile.base, hubProfile.base >= 4 ? hubProfile.name : '');
  }

  collectIropsSignals(state, input.originHub, input.originIrops, 'origin');
  collectIropsSignals(state, input.destinationHub, input.destinationIrops, 'destination');

  // Planned TMI signals (forward-looking NAS operations plan)
  if (input.plannedTmis) {
    collectPlannedTmiSignals(state, input.originHub, input.plannedTmis, 'origin');
    collectPlannedTmiSignals(state, input.destinationHub, input.plannedTmis, 'destination');
  }

  collectCompoundSignal(state, { ...input, originFaa, destinationFaa });

  return finalize(state);
}
