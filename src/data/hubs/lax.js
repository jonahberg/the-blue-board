import { hubTravel, TRAVEL_REVIEW, UNITED_2027 } from '../hub-travel.js';
import { STARLINK_EQUIPPED_LABEL, STARLINK_AS_OF, STARLINK_FLEET_SHARE_PCT } from '../starlink-facts.js';

const note = hubTravel.lax;

export const lax = {
  "iata": "LAX",
  "variant": "full",
  "title": "United Los Angeles (LAX) Hub Delays & Departures",
  "description": "Live United delays, cancellations and on-time performance at Los Angeles (LAX), United's Pacific gateway hub, with delay-risk scores.",
  "keywords": "United Airlines LAX delays, United Los Angeles status, United Airlines LAX on-time, United LAX cancellations today, United Airlines Los Angeles delays, LAX flight status, United LAX, United Airlines LAX departures",
  "ogTitle": "United Los Angeles (LAX) Hub — Live Delays & On-Time",
  "ogDescription": "Real-time United Airlines operations at Los Angeles International. Delay-risk scores, cancellations, on-time %, Starlink WiFi fleet, and schedules.",
  "ogImageAlt": "The Blue Board — United Airlines LAX Hub Status",
  "twitterTitle": "United Los Angeles (LAX) Hub — Live Delays & On-Time",
  "twitterDescription": "Delay-risk scores, cancellations, on-time performance at United's Pacific gateway. Plus the next departures.",
  "breadcrumbName": "LAX — Los Angeles",
  "airportSchema": {
    "name": "Los Angeles International Airport",
    "iataCode": "LAX",
    "addressLocality": "Los Angeles",
    "addressRegion": "CA",
    "addressCountry": "US",
    "latitude": 33.9425,
    "longitude": -118.4081,
    "url": "https://www.flylax.com"
  },
  "headerTitle": "United Airlines at <span class=\"iata\">LAX</span> — Los Angeles International",
  "subtitle": "Los Angeles · Check-in at Terminal 7 · Gates in Terminals 7 and 8",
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
      <a class="cta" href="/?hub=lax" style="margin:0">🗺️ Live LAX Map</a>
      <a class="cta" href="/?tab=schedule&hub=lax" style="margin:0">📋 LAX Schedules</a>
      <a class="cta" href="/?tab=fleet&filter=starlink" style="margin:0">📡 Starlink Fleet</a>
      <a class="cta" href="/?tab=irops&hub=lax" style="margin:0">⚠️ IROPS Monitor</a>
    </div>
  </div>

  <!-- Hub Overview -->
  <div class="section">
    <h2 id="overview">Hub Overview</h2>
    <p>Los Angeles is a gateway for flights across the Pacific. United scheduled about 145 daily departures from LAX in late September 2026.</p>
    <p>The <a href="https://www.flylax.com/lax-airline-list">LAX airline directory</a> lists United check-in at Terminal 7. United and United Express use both Terminals 7 and 8, on the south side of the terminal loop.</p>

    <div class="highlight-box">
      <span id="construction"></span>In a <a href="https://www.lawa.org/news-releases/2026/lawa-and-linxs-reach-agreement-advance-skylink-toward-passenger-service">December 3, 2026 update</a>, Los Angeles World Airports said it would announce a date once SkyLink meets passenger service requirements. The planned train will connect the terminals with Metro, parking and the rental car center.
    </div>

    <h3>Key Routes from LAX</h3>
    <ul>
      <li><strong>Domestic</strong> · SFO, ORD, DEN, EWR, IAH, IAD</li>
      <li><strong>Transpacific</strong> · NRT, HND, SYD, MEL, PVG, HKG</li>
      <li><strong>Transatlantic</strong> · LHR (year-round widebody service)</li>
      <li><strong>Latin America</strong> · CUN, PVR, SJD, GUA, SAL</li>
      <li><strong>Hawaii</strong> · HNL, OGG, LIH, KOA — multiple daily frequencies</li>
    </ul>
    <p><a href="${UNITED_2027}">United’s 2027 plan</a> includes daily service to Osaka Kansai (KIX) starting March 27.</p>
  </div>

  <!-- Delay Patterns -->
  <div class="section">
    <h2 id="delay-patterns">Delay Patterns at LAX</h2>

    <h3>Marine Layer (May–Jun)</h3>
    <p>"May Gray" and "June Gloom" bring persistent morning fog and low clouds that can reduce visibility below IFR minimums. When marine layer is thick, LAX switches to instrument approaches which reduce throughput from 4 runways to 2, causing cascading delays. Conditions typically burn off by midday.</p>

    <h3>Santa Ana Winds (Oct–Jan)</h3>
    <p>Hot, dry Santa Ana winds can force runway configuration changes and create turbulent approach conditions. While not a major delay driver, they occasionally require go-arounds and diversions, especially for regional jets.</p>

    <h3>Airspace congestion</h3>
    <p>LAX shares the LA Basin airspace with Burbank (BUR), Long Beach (LGB), Orange County (SNA), and Ontario (ONT). This creates one of the most complex approach corridors in the U.S. Late arrivals from East Coast airports — especially weather-delayed EWR and JFK flights — ripple into LAX evening operations.</p>

    <div class="highlight-box">
      <strong>Travel tip</strong> · For a late arrival, check the last Metro departure as well as the shuttle schedule.
    </div>
  </div>

  <!-- Starlink -->
  <div class="section">
    <h2 id="starlink">Starlink WiFi at LAX</h2>
    <p>The fleet tracker lists ${STARLINK_EQUIPPED_LABEL} United aircraft with Starlink as of ${STARLINK_AS_OF}, about ${STARLINK_FLEET_SHARE_PCT}% of the combined fleet. This is a systemwide figure. The aircraft assigned to your flight determines what is available on board.</p>

    <div class="highlight-box">
      <a href="/#starlink">Check the Starlink roster</a> by aircraft registration.
    </div>
  </div>

  <!-- FAQ (visible, matches schema) -->
  <div class="section">
    <h2 id="faq">Frequently Asked Questions</h2>

    <h3>Is United Airlines delayed at LAX today?</h3>
    <p>Check the departures board above for delays, cancellations and the timestamp of the latest data. Confirm any gate or departure change with United. <a href="/?hub=lax">Open the LAX map</a> for aircraft positions.</p>

    <h3>What terminal is United at LAX?</h3>
    <p>United and United Express use Terminals 7 and 8. Check in at Terminal 7 and follow the signs to the gate on your boarding pass.</p>

    <h3>How many United flights depart from LAX daily?</h3>
    <p>United scheduled about 145 departures a day in late September 2026. The total varies by season and day of the week.</p>

    <h3>Which United planes at LAX have Starlink WiFi?</h3>
    <p>Look up the registration of your assigned aircraft in the <a href="/#starlink">Starlink roster</a>. Check again if United swaps the aircraft before departure.</p>
  </div>`
};
