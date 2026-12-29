import { hubTravel, TRAVEL_REVIEW, UNITED_2027 } from '../hub-travel.js';
import { STARLINK_EQUIPPED_LABEL, STARLINK_AS_OF, STARLINK_FLEET_SHARE_PCT } from '../starlink-facts.js';

const note = hubTravel.ewr;

export const ewr = {
  "iata": "EWR",
  "variant": "full",
  "title": "United Newark (EWR) Hub Delays & Departures",
  "description": "Live United delays, cancellations and on-time performance at Newark Liberty (EWR), United’s New York gateway, with delay-risk scores.",
  "keywords": "United Airlines EWR delays, United Newark hub status, United Airlines EWR on-time, United EWR cancellations today, United Airlines Newark delays, EWR flight status, United hub Newark, United Airlines Newark departures",
  "ogTitle": "United Newark (EWR) Hub — Live Delays & On-Time",
  "ogDescription": "Real-time United Airlines operations at Newark Liberty. Delay-risk scores, cancellations, on-time %, Starlink WiFi fleet, and schedules.",
  "ogImageAlt": "The Blue Board — United Airlines EWR Hub Status",
  "twitterTitle": "United Newark (EWR) Hub — Live Delays & On-Time",
  "twitterDescription": "Delay-risk scores, cancellations, on-time performance at United's East Coast gateway. Plus the next departures.",
  "breadcrumbName": "EWR — Newark",
  "airportSchema": {
    "name": "Newark Liberty International Airport",
    "iataCode": "EWR",
    "addressLocality": "Newark",
    "addressRegion": "NJ",
    "addressCountry": "US",
    "latitude": 40.6895,
    "longitude": -74.1745,
    "url": "https://www.newarkairport.com"
  },
  "headerTitle": "United Airlines at <span class=\"iata\">EWR</span> — Newark Liberty",
  "subtitle": "Newark · Terminals A and C · United shuttle at A28 and C71",
  "jumpNav": [
    {
      "href": "#overview",
      "label": "Overview"
    },
    {
      "href": "#delay-patterns",
      "label": "Delay Patterns"
    },
    {
      "href": "#starlink",
      "label": "Starlink WiFi"
    },
    {
      "href": "#faq",
      "label": "FAQ"
    },
    {
      "href": "#all-hubs",
      "label": "All Hubs"
    }
  ],
  "contentHtml": `
  <!-- Transfers and check-in -->
  <div class="section">
    <h2>${note.heading}</h2>
    <p>${note.text}</p>
    <p><a href="${note.url}">${note.label}</a> · Checked ${TRAVEL_REVIEW}</p>
    <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:12px">
      <a class="cta" href="/?hub=ewr" style="margin:0">🗺️ Live EWR Map</a>
      <a class="cta" href="/?tab=schedule&hub=ewr" style="margin:0">📋 EWR Schedules</a>
      <a class="cta" href="/?tab=fleet&filter=starlink" style="margin:0">📡 Starlink Fleet</a>
      <a class="cta" href="/?tab=irops&hub=ewr" style="margin:0">⚠️ IROPS Monitor</a>
    </div>
  </div>

  <!-- Hub Overview -->
  <div class="section">
    <h2 id="overview">Hub Overview</h2>
    <p>Newark Liberty International Airport is United’s New York area hub. On the late-September 2026 schedule, United served about 145 destinations, with roughly 350 to 400 departures a day.</p>
    <p>United uses Terminals A and C. For a connecting flight, check the gate letter before following signs to baggage claim.</p>

    <div class="highlight-box">
      <strong>FAA scheduling limits</strong> · The <a href="https://www.govinfo.gov/content/pkg/FR-2026-06-23/html/2026-12589.htm">FAA order through October 30, 2027</a> limits scheduled flights to 36 arrivals and 36 departures per hour across airlines. A temporary ground stop is a separate restriction.
      <div style="margin-top:10px"><a href="/newark" style="font-weight:600">→ Newark Operations Center: the FAA cap, explained</a></div>
    </div>

    <div class="highlight-box">
      <strong>Starting your trip at Terminal A?</strong> Allow time for the shuttle or the roughly 15-minute walk from the AirTrain station to the terminal.
    </div>

    <h3>Key Routes from EWR</h3>
    <ul>
      <li><strong>Domestic</strong> · ORD, SFO, LAX, DEN, IAH, IAD</li>
      <li><strong>Transatlantic</strong> · LHR, FRA, CDG, MUC, FCO, ZRH, LIS, BCN, DUB, EDI, TLV</li>
      <li><strong>Latin America and the Caribbean</strong> · BOG, GRU, LIM, MEX, CUN, SJU</li>
      <li><strong>Long-haul</strong> · NRT, HND, ICN, DEL, JNB, CPT (widebody service)</li>
    </ul>
    <p><a href="${UNITED_2027}">United’s 2027 plan</a> includes eight new destinations from Newark between April and June. United plans to add Luxembourg, Ljubljana, Olbia, Catania, Ibiza, Valencia, Marseille and Terceira.</p>
  </div>

  <!-- Delay Patterns -->
  <div class="section">
    <h2 id="delay-patterns">Delay Patterns at EWR</h2>
    <p>Storms, low clouds and wind shifts can reduce the number of flights the airport can handle. Even on a clear day in Newark, weather along a flight’s route can slow departures.</p>

    <h3>How the FAA limit works</h3>
    <p>The hourly limit applies to the published schedule. Actual arrival and departure rates can be lower when a runway is unavailable or controllers need more space between aircraft.</p>

    <h3>Airspace Congestion (Year-Round)</h3>
    <p>Traffic to and from JFK and LaGuardia shares the region’s airspace. Storms over a common route can slow several airports at once.</p>

    <h3>Summer (Jun–Aug)</h3>
    <p>Thunderstorms can close a departure route even when the skies over the terminal are clear. FAA ground delay programs may hold Newark-bound aircraft at their origin.</p>

    <h3>Winter (Dec–Feb)</h3>
    <p>Snow and ice add time for deicing. Strong winds can force a change in runway direction, slowing traffic while aircraft line up again.</p>

    <div class="highlight-box">
      <strong>Travel tip</strong> · Check the gate letter after you land. A connection that changes from C to A can mean a shuttle ride.
    </div>
  </div>

  <!-- Starlink -->
  <div class="section">
    <h2 id="starlink">Starlink WiFi at EWR</h2>
    <p>The fleet tracker lists ${STARLINK_EQUIPPED_LABEL} United aircraft with Starlink as of ${STARLINK_AS_OF}, about ${STARLINK_FLEET_SHARE_PCT}% of the combined fleet. This is a systemwide figure. The aircraft assigned to your flight determines what is available on board.</p>

    <div class="highlight-box">
      <a href="/#starlink">Check the Starlink roster</a> by aircraft registration.
    </div>
  </div>

  <!-- FAQ (visible, matches schema) -->
  <div class="section">
    <h2 id="faq">Frequently Asked Questions</h2>

    <h3>Is United Airlines delayed at EWR today?</h3>
    <p>Check the departures board above for delays, cancellations and the timestamp of the latest data. Confirm any gate or departure change with United. <a href="/?hub=ewr">Open the EWR map</a> for aircraft positions.</p>

    <h3>What terminal is United at Newark?</h3>
    <p>United uses Terminals A and C. After a domestic United arrival, the airline’s shuttle between A28 and C71 lets you change terminals without another security check.</p>

    <h3>What is the FAA limit at Newark?</h3>
    <p>The FAA limits the schedule to 36 arrivals and 36 departures per hour across all airlines through October 30, 2027. Weather and runway conditions can reduce actual capacity.</p>

    <h3>How many United flights depart from EWR daily?</h3>
    <p>United scheduled roughly 350 to 400 departures a day in late September 2026. The number varies by day and season.</p>

    <h3>Which United planes at EWR have Starlink WiFi?</h3>
    <p>Look up the registration of your assigned aircraft in the <a href="/#starlink">Starlink roster</a>. Check again if United swaps the aircraft before departure.</p>
  </div>`
};
