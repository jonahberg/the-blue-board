import { hubTravel, TRAVEL_REVIEW } from '../hub-travel.js';

const note = hubTravel.gum;

export const gum = {
  "iata": "GUM",
  "variant": "compact",
  "title": "United Guam (GUM) Hub Delays & Departures",
  "description": "Live United delays, cancellations and on-time performance at Guam (GUM), United's Western Pacific hub, with delay-risk scores and departures.",
  "keywords": "United Airlines GUM delays, United Guam hub status, United Airlines GUM on-time, United GUM cancellations today, United Airlines Guam delays, GUM flight status, United hub Guam, United Airlines GUM departures, United Island Hopper",
  "ogTitle": "United Guam (GUM) Hub — Live Delays & On-Time",
  "ogDescription": "Real-time United Airlines operations at Guam International. Delay-risk scores, cancellations, on-time %, and schedules.",
  "ogImageAlt": "The Blue Board — United Airlines GUM Hub Status",
  "twitterTitle": "United Guam (GUM) Hub — Live Delays & On-Time",
  "twitterDescription": "Delay-risk scores, cancellations, on-time performance at United's Western Pacific hub. Plus the next departures.",
  "subtitle": "Guam · Island Hopper check-in closes 90 minutes before departure",
  "breadcrumbName": "GUM — Guam",
  "airportSchema": {
    "name": "Antonio B. Won Pat International Airport",
    "iataCode": "GUM",
    "icaoCode": "PGUM",
    "addressLocality": "Tamuning",
    "addressRegion": "Guam",
    "addressCountry": "GU",
    "latitude": 13.4834,
    "longitude": 144.796,
    "url": "https://www.guamairport.com/"
  },
  "contentHtml": `
  <h1>United Airlines at Guam (GUM)</h1>
  <div class="subtitle">Hub status and next departures · <a href="/">Open Full Dashboard →</a></div>

  <div class="live-bar" style="flex-direction:column;align-items:stretch;gap:12px">
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
      <div style="display:flex;align-items:center;gap:8px">
        <div class="live-dot"></div>
        <span style="font-size:11px;font-weight:600">LIVE</span>
        <span class="live-count" id="active">—</span>
        <span class="live-note">active United flights at GUM</span>
      </div>
      <div class="live-updated" id="updated-time">Loading...</div>
    </div>
    <div class="live-meta">ICAO: PGUM · Timezone: ChST (UTC+10) · United's Western Pacific hub · Home of the Island Hopper</div>
    <a href="/?hub=gum" class="live-link">Open GUM on The Blue Board →</a>
  </div>

  <div class="scroll-hint" id="scrollHint">Explore hub details below ↓</div>

  <nav class="jump-nav">
    <a href="#overview">Overview</a>
    <a href="#routes">Key Routes</a>
    <a href="#island-hopper">Island Hopper</a>
    <a href="#operations">Operations</a>
    <a href="#faq">FAQ</a>
    <a href="#all-hubs">All Hubs</a>
  </nav>

  <!-- Overview -->
  <div class="section">
    <h2 id="overview">${note.heading}</h2>
    <p>${note.text}</p>
    <p><a href="${note.url}">${note.label}</a> · Checked ${TRAVEL_REVIEW}</p>
    <p>Antonio B. Won Pat International Airport connects Guam with Japan, the Philippines, Hawaii and other Pacific islands. United’s Guam fleet includes Boeing 737 MAX 8s.</p>
  </div>

  <!-- Key Routes -->
  <div class="section">
    <h2 id="routes">Key Routes from GUM</h2>
    <ul>
      <li><strong>Japan</strong> · NRT (Tokyo Narita), HND (Tokyo Haneda), KIX (Osaka), NGO (Nagoya)</li>
      <li><strong>Hawaii</strong> · HNL (Honolulu). Check for stops when comparing the Island Hopper with a nonstop flight.</li>
      <li><strong>Saipan &amp; Taiwan</strong> · SPN (Saipan), TPE (Taipei)</li>
      <li><strong>Philippines and Palau</strong> · MNL (Manila) and ROR (Koror). Check the itinerary for stops on GUM–ROR–MNL trips.</li>
      <li><strong>Micronesia (direct)</strong> · YAP (Yap) — a standalone GUM route, not an Island Hopper stop</li>
      <li><strong>Island Hopper</strong> · The HNL–GUM route can include TKK (Chuuk), PNI (Pohnpei), KSA (Kosrae), KWA (Kwajalein) and MAJ (Majuro).</li>
    </ul>
  </div>

  <!-- Island Hopper -->
  <div class="section">
    <h2 id="island-hopper">The Island Hopper</h2>
    <p>The United Island Hopper links Honolulu and Guam in stages. The full westbound itinerary runs in this order.</p>
    <ul>
      <li><strong>HNL</strong> → MAJ (Majuro) → KWA (Kwajalein) → KSA (Kosrae) → PNI (Pohnpei) → TKK (Chuuk) → <strong>GUM</strong></li>
    </ul>
    <p>United’s <a href="https://guam.united.com/static/images/FINAL-UA_ISD-1779_GU_IslandHopperFlyer_OPA_R2.pdf">Island Hopper check-in notice (PDF)</a> explains the 90-minute cutoff.</p>
  </div>

  <!-- Operations -->
  <div class="section">
    <h2 id="operations">Operations Notes</h2>
    <p>GUM operates in Chamorro Standard Time (ChST, UTC+10) with no daylight saving time. Typhoon season runs roughly June through November, with the peak in August–October. Tropical weather can cause significant disruptions.</p>
    <p>The <a href="https://www.guamairport.com/passenger/flights/flight-schedule">Guam airport schedule</a> shows arrivals and departures by local date. For a multistop flight, it may show the next island as the destination.</p>
  </div>

  <!-- FAQ -->
  <div class="section">
    <h2 id="faq">Frequently Asked Questions</h2>

    <h3>Is United Airlines delayed at GUM today?</h3>
    <p>Check The Blue Board for real-time United delay status at Guam International Airport. The departures board near the top of this page lists the next United departures with their delays, plus today's on-time share and cancellations, and says what time its data is from.</p>

    <h3>What is the United Island Hopper?</h3>
    <p>United’s Island Hopper is a multistop flight between Honolulu and Guam. The full route calls at Majuro, Kwajalein, Kosrae, Pohnpei and Chuuk. Check-in closes 90 minutes before departure.</p>

    <h3>How do I find today’s United departures from Guam?</h3>
    <p>Check the local date in Guam and look up the next leg on the departures board. A connection through Japan may use Tokyo Narita (NRT) or Tokyo Haneda (HND).</p>

    <h3>Which United planes at GUM have Starlink WiFi?</h3>
    <p>United reports that Starlink installations are underway on the Guam-based 737 MAX 8 fleet. Look up the aircraft registration on the <a href="/#starlink">Starlink roster</a> and check again if the aircraft changes.</p>
  </div>`
};
