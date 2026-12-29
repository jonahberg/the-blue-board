import { hubTravel, TRAVEL_REVIEW, UNITED_2027 } from '../hub-travel.js';
import { STARLINK_EQUIPPED_LABEL, STARLINK_AS_OF, STARLINK_FLEET_SHARE_PCT } from '../starlink-facts.js';

const note = hubTravel.sfo;

export const sfo = {
  "iata": "SFO",
  "variant": "full",
  "title": "United San Francisco (SFO) Hub Delays & Departures",
  "description": "Live United delays, cancellations and on-time performance at San Francisco (SFO), United's Asia-Pacific gateway, with delay-risk scores.",
  "keywords": "United Airlines SFO delays, United San Francisco hub status, United Airlines SFO on-time, United SFO cancellations today, United Airlines San Francisco delays, SFO flight status, United hub San Francisco, United Airlines SFO departures",
  "ogTitle": "United San Francisco (SFO) Hub — Live Delays & On-Time",
  "ogDescription": "Real-time United Airlines operations at San Francisco International. Delay-risk scores, cancellations, on-time %, Starlink WiFi fleet, and schedules.",
  "ogImageAlt": "The Blue Board — United Airlines SFO Hub Status",
  "twitterTitle": "United San Francisco (SFO) Hub — Live Delays & On-Time",
  "twitterDescription": "Delay-risk scores, cancellations, on-time performance at United's Asia-Pacific gateway. Plus the next departures.",
  "breadcrumbName": "SFO — San Francisco",
  "airportSchema": {
    "name": "San Francisco International Airport",
    "iataCode": "SFO",
    "addressLocality": "San Francisco",
    "addressRegion": "CA",
    "addressCountry": "US",
    "latitude": 37.6213,
    "longitude": -122.379,
    "url": "https://www.flysfo.com"
  },
  "headerTitle": "United Airlines at <span class=\"iata\">SFO</span> — San Francisco International",
  "subtitle": "San Francisco · Terminals 2 and 3 · International G gates",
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
      <a class="cta" href="/?hub=sfo" style="margin:0">🗺️ Live SFO Map</a>
      <a class="cta" href="/?tab=schedule&hub=sfo" style="margin:0">📋 SFO Schedules</a>
      <a class="cta" href="/?tab=fleet&filter=starlink" style="margin:0">📡 Starlink Fleet</a>
      <a class="cta" href="/?tab=irops&hub=sfo" style="margin:0">⚠️ IROPS Monitor</a>
    </div>
  </div>

  <!-- Hub Overview -->
  <div class="section">
    <h2 id="overview">Hub Overview</h2>
    <p>San Francisco is United’s main gateway to the Asia-Pacific region. Its late-September 2026 schedule included about 310 daily departures to roughly 110 destinations.</p>
    <p>United uses <a href="https://www.flysfo.com/united">Terminals 2 and 3 for domestic service and the International Terminal G gates</a> for international flights. After a domestic arrival, follow the temporary walkways between boarding areas to stay inside security.</p>

    <div class="highlight-box">
      <span id="construction"></span>The west ticket counters and separate Terminal 3 AirTrain station are closed for <a href="https://www.flysfo.com/about/construction/terminal-3-construction">Terminal 3 West construction</a>. The counters on the east side of Terminal 3 remain open. SFO expects the replacement AirTrain station in 2027.
    </div>

    <h3>Key Routes from SFO</h3>
    <ul>
      <li><strong>Domestic</strong> · ORD, DEN, LAX, EWR, IAH, IAD</li>
      <li><strong>Asia and the Pacific</strong> · NRT, HND, ICN, PVG, PEK, SIN, SYD, MEL, TPE, HKG, MNL, KIX and winter service to Sapporo (CTS)</li>
      <li><strong>Europe</strong> · LHR, FRA, CDG, MUC, AMS, ZRH. Some routes are seasonal.</li>
      <li><strong>Latin America</strong> · CUN, PVR, SJD, MEX</li>
    </ul>
    <p>SFO lists <a href="https://www.flysfo.com/united">Sapporo</a> on the winter schedule from December 11, 2026. United <a href="${UNITED_2027}">plans to add Okinawa</a> three times a week starting March 27, 2027.</p>
  </div>

  <!-- Delay Patterns -->
  <div class="section">
    <h2 id="delay-patterns">Delay Patterns at SFO</h2>

    <h3>Fog Season (Jun–Aug)</h3>
    <p>Low coastal clouds can limit the number of aircraft landing side by side. An arrival delay can carry over to the departing flight assigned to the same aircraft.</p>

    <h3>Winter (Nov–Feb)</h3>
    <p>Pacific storm systems bring rain and low ceilings. While less impactful than fog, sustained rain events reduce approach rates and can cause moderate delays. Atmospheric rivers can produce extended periods of reduced operations.</p>

    <h3>Runway Configuration</h3>
    <p>Closely spaced parallel runways make arrival capacity sensitive to cloud cover and visibility. Check the FAA notice for the expected duration of any restrictions.</p>

    <div class="highlight-box">
      <strong>Travel tip</strong> · Low clouds can reduce arrivals before they affect departures. If your flight is waiting on an inbound aircraft, track that flight as well.
    </div>
  </div>

  <!-- Starlink -->
  <div class="section">
    <h2 id="starlink">Starlink WiFi at SFO</h2>
    <p>The fleet tracker lists ${STARLINK_EQUIPPED_LABEL} United aircraft with Starlink as of ${STARLINK_AS_OF}, about ${STARLINK_FLEET_SHARE_PCT}% of the combined fleet. This is a systemwide figure. The aircraft assigned to your flight determines what is available on board.</p>

    <div class="highlight-box">
      <a href="/#starlink">Check the Starlink roster</a> by aircraft registration.
    </div>
  </div>

  <!-- FAQ (visible, matches schema) -->
  <div class="section">
    <h2 id="faq">Frequently Asked Questions</h2>

    <h3>Is United Airlines delayed at SFO today?</h3>
    <p>Check the departures board above for delays, cancellations and the timestamp of the latest data. Confirm any gate or departure change with United. <a href="/?hub=sfo">Open the SFO map</a> for aircraft positions.</p>

    <h3>What terminal is United at SFO?</h3>
    <p>United uses Terminals 2 and 3 for domestic flights and International G for international service. During construction, check in at Terminal 2 for D or E gates and Terminal 3 for F gates.</p>

    <h3>How many United flights depart from SFO daily?</h3>
    <p>United scheduled about 310 departures a day in late September 2026. The total varies by season and day of the week.</p>

    <h3>Which United planes at SFO have Starlink WiFi?</h3>
    <p>Look up the registration of your assigned aircraft in the <a href="/#starlink">Starlink roster</a>. Check again if United swaps the aircraft before departure.</p>
  </div>`
};
