import { hubTravel, TRAVEL_REVIEW } from '../hub-travel.js';
import { STARLINK_EQUIPPED_LABEL, STARLINK_AS_OF, STARLINK_FLEET_SHARE_PCT } from '../starlink-facts.js';

const note = hubTravel.ord;

export const ord = {
  "iata": "ORD",
  "variant": "full",
  "title": "United Chicago O'Hare (ORD) Hub Delays & Departures",
  "description": "Live United delays, cancellations and on-time performance at Chicago O'Hare (ORD), United's largest hub, with delay-risk scores and departures.",
  "keywords": "United Airlines ORD delays, United Chicago O'Hare hub status, United Airlines ORD on-time, United ORD cancellations today, United Airlines Chicago delays, ORD flight status, United hub Chicago, United Airlines O'Hare departures",
  "ogTitle": "United O'Hare (ORD) Hub — Live Delays & On-Time",
  "ogDescription": "Real-time United Airlines operations at Chicago O'Hare. Delay-risk scores, cancellations, on-time %, Starlink WiFi fleet, and schedules.",
  "ogImageAlt": "The Blue Board — United Airlines ORD Hub Status",
  "twitterTitle": "United O'Hare (ORD) Hub — Live Delays & On-Time",
  "twitterDescription": "Delay-risk scores, cancellations, on-time performance at United's largest hub. Plus the next departures.",
  "breadcrumbName": "ORD — Chicago O'Hare",
  "airportSchema": {
    "name": "Chicago O'Hare International Airport",
    "iataCode": "ORD",
    "addressLocality": "Chicago",
    "addressRegion": "IL",
    "addressCountry": "US",
    "latitude": 41.9742,
    "longitude": -87.9073,
    "url": "https://www.flychicago.com/ohare"
  },
  "headerTitle": "United Airlines at <span class=\"iata\">ORD</span> — Chicago O'Hare",
  "subtitle": "Chicago O’Hare · Terminal 1, B and C gates · Terminal 2, E and F gates",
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
      "href": "#construction",
      "label": "Construction"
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
      <a class="cta" href="/?hub=ord" style="margin:0">🗺️ Live ORD Map</a>
      <a class="cta" href="/?tab=schedule&hub=ord" style="margin:0">📋 ORD Schedules</a>
      <a class="cta" href="/?tab=fleet&filter=starlink" style="margin:0">📡 Starlink Fleet</a>
      <a class="cta" href="/?tab=irops&hub=ord" style="margin:0">⚠️ IROPS Monitor</a>
    </div>
  </div>

  <!-- Hub Overview -->
  <div class="section">
    <h2 id="overview">Hub Overview</h2>
    <p>Chicago O’Hare is United’s largest hub. In late September 2026, the airline scheduled about 640 daily departures to roughly 180 destinations.</p>
    <p>United primarily uses Terminal 1, with gates in Concourses B and C. Some United Express flights use Terminal 2, including the E and F gates. The underground passage connects B and C within Terminal 1.</p>

    <div class="highlight-box">
      <span id="construction"></span>Chicago’s <a href="https://www.ord21.com/projects/Pages/TheNewConcourseE.aspx">new Concourse E</a> is under construction. Chicago broke ground on November 17, 2026. The city expects the first 14 gates to open in 2030 and another 10 in 2034. Today’s E gates are in Terminal 2.
    </div>

    <h3>Key Routes from ORD</h3>
    <ul>
      <li><strong>Domestic</strong> · SFO, LAX, DEN, EWR, IAD, IAH</li>
      <li><strong>Europe and the Middle East</strong> · LHR, FRA, CDG, MUC, FCO, DUB, ZRH, TLV</li>
      <li><strong>Tokyo</strong> · HND and NRT. Check the airport code before booking a connection.</li>
      <li><strong>Latin America</strong> · CUN, SJD, MEX, GRU, SJU</li>
    </ul>
  </div>

  <!-- Delay Patterns -->
  <div class="section">
    <h2 id="delay-patterns">Delay Patterns at ORD</h2>
    <p>Weather can limit runway capacity even when your aircraft is at the gate. The <a href="https://www.govinfo.gov/content/pkg/FR-2026-07-14/html/2026-14147.htm">FAA scheduling order</a> for O’Hare runs through October 30, 2027. It sets airport-wide limits while work on the airfield continues.</p>

    <h3>Summer (Jun–Aug)</h3>
    <p>Thunderstorms can block arrival routes or slow departures. If the FAA holds flights bound for Chicago at other airports, your inbound aircraft may still be waiting to take off.</p>

    <h3>Winter (Dec–Feb)</h3>
    <p>Snow, ice, and low-visibility conditions reduce runway capacity. De-icing adds time to departures. ORD's parallel runway configuration is particularly sensitive to crosswinds during winter storms.</p>

    <h3>Year-Round</h3>
    <p>East Coast congestion — especially at Newark (EWR) and JFK — frequently ripples westward, causing inbound delays at ORD. Late-evening flights are often affected by cumulative delays from earlier in the day.</p>

    <div class="highlight-box">
      <strong>Travel tip</strong> · For a connection between a B gate and a C gate, follow the underground walkway signs inside Terminal 1.
    </div>
  </div>

  <!-- Starlink -->
  <div class="section">
    <h2 id="starlink">Starlink WiFi at ORD</h2>
    <p>The fleet tracker lists ${STARLINK_EQUIPPED_LABEL} United aircraft with Starlink as of ${STARLINK_AS_OF}, about ${STARLINK_FLEET_SHARE_PCT}% of the combined fleet. This is a systemwide figure. The aircraft assigned to your flight determines what is available on board.</p>

    <div class="highlight-box">
      <a href="/#starlink">Check the Starlink roster</a> by aircraft registration.
    </div>
  </div>

  <!-- FAQ (visible, matches schema) -->
  <div class="section">
    <h2 id="faq">Frequently Asked Questions</h2>

    <h3>Is United Airlines delayed at ORD today?</h3>
    <p>Check the departures board above for delays, cancellations and the timestamp of the latest data. Confirm any gate or departure change with United. <a href="/?hub=ord">Open the ORD map</a> for aircraft positions.</p>

    <h3>What terminal is United at O'Hare?</h3>
    <p>United primarily uses Terminal 1, Concourses B and C. Some United Express flights depart from Terminal 2, Concourses E and F. Domestic passengers can walk between those terminals after security.</p>

    <h3>How many United flights depart from ORD daily?</h3>
    <p>United scheduled about 640 departures a day in late September 2026. The number varies by season and day of the week.</p>

    <h3>Which United planes at ORD have Starlink WiFi?</h3>
    <p>Look up the registration of your assigned aircraft in the <a href="/#starlink">Starlink roster</a>. Check again if United swaps the aircraft before departure.</p>
  </div>`
};
