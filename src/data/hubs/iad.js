import { CARTAGENA_LAUNCH, hubTravel, TRAVEL_REVIEW, UNITED_2027 } from '../hub-travel.js';
import { STARLINK_EQUIPPED_LABEL, STARLINK_AS_OF, STARLINK_FLEET_SHARE_PCT } from '../starlink-facts.js';

const note = hubTravel.iad;

export const iad = {
  "iata": "IAD",
  "variant": "full",
  "title": "United Washington Dulles (IAD) Hub Delays & Departures",
  "description": "Live United delays, cancellations and on-time performance at Washington Dulles (IAD), United's D.C. hub, with delay-risk scores and departures.",
  "keywords": "United Airlines IAD delays, United Washington Dulles hub status, United Airlines IAD on-time, United IAD cancellations today, United Airlines Dulles delays, IAD flight status, United hub Washington, United Airlines Dulles departures",
  "ogTitle": "United Dulles (IAD) Hub — Live Delays & On-Time",
  "ogDescription": "Real-time United Airlines operations at Washington Dulles. Delay-risk scores, cancellations, on-time %, Starlink WiFi fleet, and schedules.",
  "ogImageAlt": "The Blue Board — United Airlines IAD Hub Status",
  "twitterTitle": "United Dulles (IAD) Hub — Live Delays & On-Time",
  "twitterDescription": "Delay-risk scores, cancellations, on-time performance at United's Washington D.C. hub. Plus the next departures.",
  "breadcrumbName": "IAD — Washington Dulles",
  "airportSchema": {
    "name": "Washington Dulles International Airport",
    "iataCode": "IAD",
    "addressLocality": "Dulles",
    "addressRegion": "VA",
    "addressCountry": "US",
    "latitude": 38.9531,
    "longitude": -77.4565,
    "url": "https://www.flydulles.com"
  },
  "headerTitle": "United Airlines at <span class=\"iata\">IAD</span> — Washington Dulles",
  "subtitle": "Washington Dulles · Concourses C, D and E · AeroTrain to Concourse E",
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
      <a class="cta" href="/?hub=iad" style="margin:0">🗺️ Live IAD Map</a>
      <a class="cta" href="/?tab=schedule&hub=iad" style="margin:0">📋 IAD Schedules</a>
      <a class="cta" href="/?tab=fleet&filter=starlink" style="margin:0">📡 Starlink Fleet</a>
      <a class="cta" href="/?tab=irops&hub=iad" style="margin:0">⚠️ IROPS Monitor</a>
    </div>
  </div>

  <!-- Hub Overview -->
  <div class="section">
    <h2 id="overview">Hub Overview</h2>
    <p>Washington Dulles connects the capital region with cities across the Atlantic. United’s late-September 2026 schedule included about 265 departures a day to roughly 110 destinations.</p>
    <p>United uses C, D and E gates at Dulles. <a href="https://www.mwaa.com/overview-dulles">Mobile lounges</a> carry passengers between the main terminal and D gates. The airport lists <a href="https://www.flydulles.com/travel-information/services-amenities/airport-lounges">United Polaris near C18</a> and United Clubs near C7, C17, D8 and the E AeroTrain station.</p>

    <div class="highlight-box">
      <span id="construction"></span><strong>Concourse E opened November 10, 2026.</strong> The <a href="https://www.mwaa.com/news/dulles-international-unveils-concourse-e">new concourse</a> has direct AeroTrain access and a United Club of nearly 40,000 square feet.
    </div>

    <h3>Key Routes from IAD</h3>
    <ul>
      <li><strong>Domestic</strong> · ORD, DEN, SFO, LAX, IAH, EWR</li>
      <li><strong>Europe and the Middle East</strong> · LHR, FRA, CDG, MUC, ZRH, AMS, BRU, LIS, DUB, TLV</li>
      <li><strong>Africa</strong> · ACC, LOS, CPT (frequencies vary)</li>
      <li><strong>Latin America and the Caribbean</strong> · CUN, SJU, MEX, GRU, PUJ, CTG</li>
    </ul>
    <p>United <a href="${CARTAGENA_LAUNCH}">began flying to Cartagena (CTG) on December 17, 2026</a>. See the <a href="https://www.flydulles.com/nonstop-cartagena">Dulles route guide</a>. United <a href="${UNITED_2027}">plans to add Toulouse on April 26 and Milan on May 28, 2027</a>.</p>
  </div>

  <!-- Delay Patterns -->
  <div class="section">
    <h2 id="delay-patterns">Delay Patterns at IAD</h2>

    <h3>Summer (Jun–Aug)</h3>
    <p>Thunderstorms along the Eastern Seaboard are the primary delay driver. Afternoon convective weather can trigger ground delay programs and ground stops. The D.C. metro area frequently experiences severe weather that impacts IAD, DCA, and BWI simultaneously.</p>

    <h3>Winter (Dec–Feb)</h3>
    <p>Snow, ice, and nor'easters impact IAD operations. While the D.C. area receives moderate snowfall compared to northern cities, even modest accumulations can cause significant disruption due to limited de-icing capacity and regional ground transportation impacts.</p>

    <h3>Airspace Congestion</h3>
    <p>Delays elsewhere along the Northeast corridor can hold a flight at Dulles even when the runways here are clear.</p>

    <div class="highlight-box">
      <strong>Travel tip</strong> · Look up your connecting gate before leaving the concourse. A move from C to D may be easier on foot than via the main terminal.
    </div>
  </div>

  <!-- Starlink -->
  <div class="section">
    <h2 id="starlink">Starlink WiFi at IAD</h2>
    <p>The fleet tracker lists ${STARLINK_EQUIPPED_LABEL} United aircraft with Starlink as of ${STARLINK_AS_OF}, about ${STARLINK_FLEET_SHARE_PCT}% of the combined fleet. This is a systemwide figure. The aircraft assigned to your flight determines what is available on board.</p>

    <div class="highlight-box">
      <a href="/#starlink">Check the Starlink roster</a> by aircraft registration.
    </div>
  </div>

  <!-- FAQ (visible, matches schema) -->
  <div class="section">
    <h2 id="faq">Frequently Asked Questions</h2>

    <h3>Is United Airlines delayed at IAD today?</h3>
    <p>Check the departures board above for delays, cancellations and the timestamp of the latest data. Confirm any gate or departure change with United. <a href="/?hub=iad">Open the IAD map</a> for aircraft positions.</p>

    <h3>What concourse is United at Dulles?</h3>
    <p>Check the gate letter for your United flight. C, D and E all serve United. Concourse E handles both domestic and international flights. The Polaris lounge is near C18.</p>

    <h3>How many United flights depart from IAD daily?</h3>
    <p>United scheduled about 265 departures a day in late September 2026. The total varies by season and day of the week.</p>

    <h3>Which United planes at IAD have Starlink WiFi?</h3>
    <p>Look up the registration of your assigned aircraft in the <a href="/#starlink">Starlink roster</a>. Check again if United swaps the aircraft before departure.</p>
  </div>`
};
