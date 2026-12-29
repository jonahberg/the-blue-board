import { CARTAGENA_LAUNCH, hubTravel, TRAVEL_REVIEW } from '../hub-travel.js';
import { STARLINK_EQUIPPED_LABEL, STARLINK_AS_OF, STARLINK_FLEET_SHARE_PCT } from '../starlink-facts.js';

const note = hubTravel.iah;

export const iah = {
  "iata": "IAH",
  "variant": "full",
  "title": "United Houston (IAH) Hub Delays & Departures",
  "description": "Live United delays, cancellations and on-time performance at Houston Intercontinental (IAH), United's Latin America gateway, with delay-risk scores.",
  "keywords": "United Airlines IAH delays, United Houston hub status, United Airlines IAH on-time, United IAH cancellations today, United Airlines Houston delays, IAH flight status, United hub Houston, United Airlines Houston departures",
  "ogTitle": "United Houston (IAH) Hub — Live Delays & On-Time",
  "ogDescription": "Real-time United Airlines operations at Houston Intercontinental. Delay-risk scores, cancellations, on-time %, Starlink WiFi fleet, and schedules.",
  "ogImageAlt": "The Blue Board — United Airlines IAH Hub Status",
  "twitterTitle": "United Houston (IAH) Hub — Live Delays & On-Time",
  "twitterDescription": "Delay-risk scores, cancellations, on-time performance at United's Latin America gateway. Plus the next departures.",
  "breadcrumbName": "IAH — Houston",
  "airportSchema": {
    "name": "George Bush Intercontinental Airport",
    "iataCode": "IAH",
    "addressLocality": "Houston",
    "addressRegion": "TX",
    "addressCountry": "US",
    "latitude": 29.9902,
    "longitude": -95.3368,
    "url": "https://www.fly2houston.com/iah"
  },
  "headerTitle": "United Airlines at <span class=\"iata\">IAH</span> — Houston Intercontinental",
  "subtitle": "Houston · Terminals B, C and E · Terminal B ticketing has reopened",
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
      <a class="cta" href="/?hub=iah" style="margin:0">🗺️ Live IAH Map</a>
      <a class="cta" href="/?tab=schedule&hub=iah" style="margin:0">📋 IAH Schedules</a>
      <a class="cta" href="/?tab=fleet&filter=starlink" style="margin:0">📡 Starlink Fleet</a>
      <a class="cta" href="/?tab=irops&hub=iah" style="margin:0">⚠️ IROPS Monitor</a>
    </div>
  </div>

  <!-- Hub Overview -->
  <div class="section">
    <h2 id="overview">Hub Overview</h2>
    <p>Houston is United’s main gateway to Latin America. In October 2026, United reported roughly 500 daily departures from George Bush Intercontinental Airport.</p>
    <p>United uses gates in Terminals B, C and E. For a connection after security, take the <a href="https://www.fly2houston.com/airport-business/newsroom/articles/item/iah-subway-or-skyway-which-train-should-you-take/">Skyway</a>. The Subway runs outside security and serves the airport hotel.</p>

    <div class="highlight-box">
      <span id="construction"></span>The North Concourse opened in October 2026. <a href="https://www.fly2houston.com/airport-business/newsroom/press-releases/item/houston-airports-expects-3-3-million-holiday-travelers-as-iah-terminal-b-lobby-reopens/">Houston Airports</a> restored ticketing and passenger drop-off at Terminal B on December 16, 2026. Travelers can now drive directly to departures at all five terminals.
    </div>

    <h3>Key Routes from IAH</h3>
    <ul>
      <li><strong>Domestic</strong> · ORD, DEN, SFO, LAX, EWR, IAD</li>
      <li><strong>Latin America</strong> · MEX, GDL, CUN, BOG, LIM, GRU, EZE, PTY, SJO, SAL, GUA, TGZ, CTG and seasonal SCL</li>
      <li><strong>Transatlantic</strong> · LHR, FRA, AMS</li>
      <li><strong>Pacific</strong> · NRT and seasonal SYD</li>
    </ul>
    <p>United <a href="${CARTAGENA_LAUNCH}">began flying to Cartagena (CTG) on December 17, 2026</a>. <a href="https://www.fly2houston.com/airport-business/newsroom/press-releases/item/united-airlines-launches-new-nonstop-service-between-houston-and-cartagena/">Houston Airports</a> lists four weekly flights for winter.</p>
  </div>

  <!-- Delay Patterns -->
  <div class="section">
    <h2 id="delay-patterns">Delay Patterns at IAH</h2>

    <h3>Summer (May–Sep)</h3>
    <p>Gulf Coast thunderstorms can block arrival routes and interrupt ramp work. Check the status of both flights if you are connecting.</p>

    <h3>Hurricane Season (Jun–Nov)</h3>
    <p>Tropical storms and hurricanes in the Gulf of Mexico can shut down IAH operations for days. Even distant tropical systems can produce sustained rain bands and wind that reduce capacity. Hurricane preparations may trigger preemptive cancellations 24–48 hours before landfall.</p>

    <h3>Winter (Dec–Feb)</h3>
    <p>Rare ice storms and freezing rain events can paralyze operations, as IAH has limited de-icing infrastructure compared to northern hubs. Fog is also common in winter mornings along the Gulf Coast.</p>

    <div class="highlight-box">
      <strong>Travel tip</strong> · A storm can delay the aircraft arriving from another city even after the weather clears in Houston. Check the inbound flight before leaving the gate.
    </div>
  </div>

  <!-- Starlink -->
  <div class="section">
    <h2 id="starlink">Starlink WiFi at IAH</h2>
    <p>The fleet tracker lists ${STARLINK_EQUIPPED_LABEL} United aircraft with Starlink as of ${STARLINK_AS_OF}, about ${STARLINK_FLEET_SHARE_PCT}% of the combined fleet. This is a systemwide figure. The aircraft assigned to your flight determines what is available on board.</p>

    <div class="highlight-box">
      <a href="/#starlink">Check the Starlink roster</a> by aircraft registration.
    </div>
  </div>

  <!-- FAQ (visible, matches schema) -->
  <div class="section">
    <h2 id="faq">Frequently Asked Questions</h2>

    <h3>Is United Airlines delayed at IAH today?</h3>
    <p>Check the departures board above for delays, cancellations and the timestamp of the latest data. Confirm any gate or departure change with United. <a href="/?hub=iah">Open the IAH map</a> for aircraft positions.</p>

    <h3>What terminal is United at Houston?</h3>
    <p>United uses Terminals B, C and E. Terminal B check-in has reopened. If you are already past security, take the Skyway between terminals.</p>

    <h3>How many United flights depart from IAH daily?</h3>
    <p>United reported about 500 daily departures from Houston in October 2026. The total varies by season and day of the week.</p>

    <h3>Which United planes at IAH have Starlink WiFi?</h3>
    <p>Look up the registration of your assigned aircraft in the <a href="/#starlink">Starlink roster</a>. Check again if United swaps the aircraft before departure.</p>
  </div>`
};
