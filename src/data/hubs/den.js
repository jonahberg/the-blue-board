import { hubTravel, TRAVEL_REVIEW, UNITED_2027 } from '../hub-travel.js';
import { STARLINK_EQUIPPED_LABEL, STARLINK_AS_OF, STARLINK_FLEET_SHARE_PCT } from '../starlink-facts.js';

const note = hubTravel.den;

export const den = {
  "iata": "DEN",
  "variant": "full",
  "title": "United Denver (DEN) Hub Delays & Departures",
  "description": "Live United delays, cancellations and on-time performance at Denver (DEN), United's second-largest hub, with delay-risk scores and departures.",
  "keywords": "United Airlines DEN delays, United Denver hub status, United Airlines DEN on-time, United DEN cancellations today, United Airlines Denver delays, DEN flight status, United hub Denver, United Airlines Denver departures",
  "ogTitle": "United Denver (DEN) Hub — Live Delays & On-Time",
  "ogDescription": "Real-time United Airlines operations at Denver International. Delay-risk scores, cancellations, on-time %, Starlink WiFi fleet, and schedules.",
  "ogImageAlt": "The Blue Board — United Airlines DEN Hub Status",
  "twitterTitle": "United Denver (DEN) Hub — Live Delays & On-Time",
  "twitterDescription": "Delay-risk scores, cancellations, on-time performance at United's second-largest hub. Plus the next departures.",
  "breadcrumbName": "DEN — Denver",
  "airportSchema": {
    "name": "Denver International Airport",
    "iataCode": "DEN",
    "addressLocality": "Denver",
    "addressRegion": "CO",
    "addressCountry": "US",
    "latitude": 39.8561,
    "longitude": -104.6737,
    "url": "https://www.flydenver.com"
  },
  "headerTitle": "United Airlines at <span class=\"iata\">DEN</span> — Denver International",
  "subtitle": "Denver · United check-in on Level 6 West · Concourses A and B",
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
      <a class="cta" href="/?hub=den" style="margin:0">🗺️ Live DEN Map</a>
      <a class="cta" href="/?tab=schedule&hub=den" style="margin:0">📋 DEN Schedules</a>
      <a class="cta" href="/?tab=fleet&filter=starlink" style="margin:0">📡 Starlink Fleet</a>
      <a class="cta" href="/?tab=irops&hub=den" style="margin:0">⚠️ IROPS Monitor</a>
    </div>
  </div>

  <!-- Hub Overview -->
  <div class="section">
    <h2 id="overview">Hub Overview</h2>
    <p>Denver is a major connecting point for United flights across the Mountain West. Its late-September 2026 schedule included about 570 departures a day to more than 180 destinations.</p>
    <p>From the main terminal, the airport train serves all three concourses. For a connection between A and B, follow signs to the train near the center of the concourse.</p>

    <div class="highlight-box">
      <span id="construction"></span>Denver opened the <a href="https://www.flydenver.com/press-release/denver-international-airport-unveils-newly-transformed-north-end-and-returns-iconic-artworks-to-the-great-hall/">North Security Checkpoint</a> in October 2026 for passengers continuing after international arrivals. The airport recommends the East and West checkpoints on Level 6 for TSA PreCheck, CLEAR and travelers who need assistance.
    </div>

    <h3>Key Routes from DEN</h3>
    <ul>
      <li><strong>Domestic</strong> · ORD, SFO, LAX, EWR, IAH, IAD</li>
      <li><strong>Europe</strong> · LHR, FRA, MUC. Munich service varies by season.</li>
      <li><strong>Pacific</strong> · NRT — daily nonstop to Tokyo-Narita</li>
      <li><strong>Latin America</strong> · CUN, SJD, PVR, LIR (seasonal)</li>
      <li><strong>Mountain West</strong> · Extensive regional network to ski destinations including EGE, HDN, MTJ, JAC, SUN</li>
    </ul>
    <p><a href="${UNITED_2027}">United’s 2027 plan</a> includes daily flights to Paris Charles de Gaulle (CDG) starting May 27.</p>
  </div>

  <!-- Delay Patterns -->
  <div class="section">
    <h2 id="delay-patterns">Delay Patterns at DEN</h2>

    <h3>Winter (Nov–Mar)</h3>
    <p>Blowing snow can reduce visibility on the airfield. Deicing and runway clearing can continue after the snow stops.</p>

    <h3>Summer (Jun–Aug)</h3>
    <p>Thunderstorms along the Front Range can disrupt arrivals and departures. Lightning can also interrupt work on the ramp, including baggage handling.</p>

    <h3>Spring (Mar–May)</h3>
    <p>Late-season snowstorms are common and often the heaviest of the year. March and April blizzards regularly disrupt DEN operations. Wind events can also reduce runway capacity.</p>

    <div class="highlight-box">
      <strong>Travel tip</strong> · If snow is slowing operations, check both the gate departure time and the arrival of your inbound aircraft.
    </div>
  </div>

  <!-- Starlink -->
  <div class="section">
    <h2 id="starlink">Starlink WiFi at DEN</h2>
    <p>The fleet tracker lists ${STARLINK_EQUIPPED_LABEL} United aircraft with Starlink as of ${STARLINK_AS_OF}, about ${STARLINK_FLEET_SHARE_PCT}% of the combined fleet. This is a systemwide figure. The aircraft assigned to your flight determines what is available on board.</p>

    <div class="highlight-box">
      <a href="/#starlink">Check the Starlink roster</a> by aircraft registration.
    </div>
  </div>

  <!-- FAQ (visible, matches schema) -->
  <div class="section">
    <h2 id="faq">Frequently Asked Questions</h2>

    <h3>Is United Airlines delayed at DEN today?</h3>
    <p>Check the departures board above for delays, cancellations and the timestamp of the latest data. Confirm any gate or departure change with United. <a href="/?hub=den">Open the DEN map</a> for aircraft positions.</p>

    <h3>What concourse is United at Denver?</h3>
    <p>United uses Concourses A and B at Denver. Check the gate letter before taking the train. United check-in is on Level 6 West.</p>

    <h3>How many United flights depart from DEN daily?</h3>
    <p>United scheduled about 570 departures a day in late September 2026. The total varies by season and day of the week.</p>

    <h3>Which United planes at DEN have Starlink WiFi?</h3>
    <p>Look up the registration of your assigned aircraft in the <a href="/#starlink">Starlink roster</a>. Check again if United swaps the aircraft before departure.</p>
  </div>`
};
