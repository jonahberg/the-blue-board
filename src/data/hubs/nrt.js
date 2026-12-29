import { hubTravel, TRAVEL_REVIEW } from '../hub-travel.js';

const note = hubTravel.nrt;

export const nrt = {
  "iata": "NRT",
  "variant": "compact",
  "title": "United Tokyo Narita (NRT) Delays & Departures",
  "description": "Live United delays, cancellations and on-time performance at Tokyo Narita (NRT), United's Asia-Pacific connecting point, with delay-risk scores.",
  "keywords": "United Airlines NRT delays, United Tokyo Narita flight status, United Airlines NRT on-time, United NRT cancellations today, United Airlines Tokyo Narita delays, NRT flight status, United Tokyo Narita connections, United Airlines NRT departures",
  "ogTitle": "United Tokyo Narita (NRT) — Live Delays & On-Time",
  "ogDescription": "Real-time United Airlines operations at Narita International. Delay-risk scores, cancellations, on-time %, Starlink WiFi fleet, and schedules.",
  "ogImageAlt": "The Blue Board — United Airlines NRT Gateway Status",
  "twitterTitle": "United Tokyo Narita (NRT) — Live Delays & On-Time",
  "twitterDescription": "United departures, delays and cancellations at Tokyo Narita, plus Terminal 1 check-in and onward connections.",
  "subtitle": "Tokyo Narita · Terminal 1 South Wing · Check-in on the fourth floor",
  "breadcrumbName": "NRT — Tokyo Narita",
  "airportSchema": {
    "name": "Narita International Airport",
    "iataCode": "NRT",
    "icaoCode": "RJAA",
    "addressLocality": "Narita",
    "addressRegion": "Chiba",
    "addressCountry": "JP",
    "latitude": 35.772,
    "longitude": 140.3929,
    "url": "https://www.narita-airport.jp/en/"
  },
  "contentHtml": `
  <h1>United Airlines at Tokyo Narita (NRT)</h1>
  <div class="subtitle">Gateway status and next departures · <a href="/">Open Full Dashboard →</a></div>

  <div class="live-bar" style="flex-direction:column;align-items:stretch;gap:12px">
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
      <div style="display:flex;align-items:center;gap:8px">
        <div class="live-dot"></div>
        <span style="font-size:11px;font-weight:600">LIVE</span>
        <span class="live-count" id="active">—</span>
        <span class="live-note">active United flights at NRT</span>
      </div>
      <div class="live-updated" id="updated-time">Loading...</div>
    </div>
    <div class="live-meta">ICAO: RJAA · Timezone: JST (UTC+9) · United's Asia-Pacific connecting point (United also serves Tokyo Haneda/HND) · Terminal 1</div>
    <a href="/?hub=nrt" class="live-link">Open NRT on The Blue Board →</a>
  </div>

  <div class="scroll-hint" id="scrollHint">Explore hub details below ↓</div>

  <nav class="jump-nav">
    <a href="#overview">Overview</a>
    <a href="#routes">Key Routes</a>
    <a href="#operations">Operations</a>
    <a href="#faq">FAQ</a>
    <a href="#all-hubs">All Hubs</a>
  </nav>

  <!-- Overview -->
  <div class="section">
    <h2 id="overview">${note.heading}</h2>
    <p>${note.text}</p>
    <p><a href="${note.url}">${note.label}</a> · Checked ${TRAVEL_REVIEW}</p>

    <h3>Terminal and lounges</h3>
    <ul>
      <li><strong>United check-in</strong> · Terminal 1, South Wing, fourth floor.</li>
      <li><strong>United Club</strong> · <a href="https://www.narita-airport.jp/en/service/lounge/airport/">Terminal 1 Central Building</a>, third floor, beyond international security.</li>
      <li><strong>Polaris</strong> · Narita has no separate United Polaris lounge. Check your eligibility for the United Club.</li>
    </ul>
  </div>

  <!-- Key Routes -->
  <div class="section">
    <h2 id="routes">Key Routes from NRT</h2>
    <ul>
      <li><strong>U.S. mainland</strong> · SFO, DEN, IAH, LAX, EWR and ORD. The ORD–NRT route began in October 2026.</li>
      <li><strong>Regional Pacific and Asia</strong> · GUM (Guam), CEB (Cebu), KHH (Kaohsiung), ROR (Palau), SPN (Saipan) and seasonal UBN (Ulaanbaatar).</li>
      <li><strong>Onward connections</strong> · Star Alliance partner ANA and other carriers throughout Japan and broader Asia.</li>
    </ul>
    <p>United’s <a href="https://japan.united.com/network">Japan network guide</a> lists October 25, 2026 as the first departure from Narita to Chicago. Check the departure airport and local date on each ticket.</p>
  </div>

  <!-- Operations -->
  <div class="section">
    <h2 id="operations">Operations Notes</h2>
    <p>Japan Standard Time is UTC+9 all year. A flight from the U.S. mainland can reach Japan on the next calendar day. Use the local arrival date to plan rail connections and hotel check-in.</p>
    <p>Typhoons can disrupt flights and trains serving the airport. Leave time for a change of airport if the next leg leaves from Haneda.</p>
  </div>

  <!-- FAQ -->
  <div class="section">
    <h2 id="faq">Frequently Asked Questions</h2>

    <h3>Is United Airlines delayed at NRT today?</h3>
    <p>Check The Blue Board for real-time United delay status at Tokyo Narita International Airport. The departures board near the top of this page lists the next United departures with their delays, plus today's on-time share and cancellations, and says what time its data is from.</p>

    <h3>What terminal is United at NRT?</h3>
    <p>Check in on the fourth floor of Terminal 1, South Wing. The United Club is on the third floor of the Central Building after international security.</p>

    <h3>How many United flights operate from NRT daily?</h3>
    <p>United scheduled about 10 departures a day in late September 2026, before adding the Chicago route in October. See the departures board for today’s flights.</p>

    <h3>Is Narita or Haneda United's main Tokyo airport?</h3>
    <p>United flies to both Tokyo airports. Narita connects mainland U.S. flights with routes to Guam and other Pacific destinations. Check your ticket for NRT or HND before heading to the airport.</p>

    <h3>Which United planes at NRT have Starlink WiFi?</h3>
    <p>Check the assigned aircraft in the <a href="/#starlink">Starlink roster</a>. Two flights on the same route can have different equipment.</p>
  </div>`
};
