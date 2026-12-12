import { STARLINK_EQUIPPED_LABEL, STARLINK_AS_OF, STARLINK_FLEET_SHARE_PCT } from '../starlink-facts.js';

export const ord = {
  "iata": "ORD",
  "variant": "full",
  "title": "United O'Hare Hub Delays & On-Time",
  "description": "Live United delays, cancellations and on-time performance at Chicago O'Hare (ORD), United's largest hub, with delay-risk scores and departures.",
  "keywords": "United Airlines ORD delays, United Chicago O'Hare hub status, United Airlines ORD on-time, United ORD cancellations today, United Airlines Chicago delays, ORD flight status, United hub Chicago, United Airlines O'Hare departures",
  "ogTitle": "United O'Hare (ORD) Hub — Live Delays & On-Time",
  "ogDescription": "Real-time United Airlines operations at Chicago O'Hare. Delay-risk scores, cancellations, on-time %, Starlink WiFi fleet, and schedules.",
  "ogImageAlt": "The Blue Board — United Airlines ORD Hub Status",
  "twitterTitle": "United O'Hare (ORD) Hub — Live Delays & On-Time",
  "twitterDescription": "Delay-risk scores, cancellations, on-time performance at United's largest hub. Plus the next departures.",
  "breadcrumbName": "ORD — Chicago O'Hare",
  "faqSchema": [
    {
      "question": "Is United Airlines delayed at ORD today?",
      "answer": "The Blue Board tracks every United Airlines flight at Chicago O'Hare in real time. The departures board near the top of this page lists the next United departures with their delays, plus today's on-time share and cancellations, and says what time its data is from. For flight-level detail, open ORD on The Blue Board, where the live map updates every 30 seconds."
    },
    {
      "question": "What terminal is United Airlines at O'Hare?",
      "answer": "United Airlines operates primarily out of Terminal 1 (Concourses B and C) at Chicago O'Hare International Airport. United Club lounges are located in both concourses. United Express regional flights also depart from Terminal 2 (Concourse E and F)."
    },
    {
      "question": "How many United flights depart from ORD daily?",
      "answer": "United Airlines operates about 640 daily departures from Chicago O'Hare on its late-September 2026 schedule (more at the summer peak), making it United's largest hub by flight volume. ORD connects to about 180 nonstop destinations at this time of year, more in summer. Note: the FAA capped O'Hare at 2,708 scheduled operations a day from June 2 to October 24, 2026, so United cut more than 100 daily departures from its summer plan — to about 650 a day from the 780 it had scheduled. The cap has been extended through October 30, 2027."
    },
    {
      "question": "Which United planes at ORD have Starlink WiFi?",
      "answer": `United's Starlink WiFi is free for all MileagePlus members, gate-to-gate. As of ${STARLINK_AS_OF}, ${STARLINK_EQUIPPED_LABEL} United aircraft are equipped (about ${STARLINK_FLEET_SHARE_PCT}% of the combined fleet). United Express regional jets led the rollout — Embraer 175s first, starting May 2025 — and over half the regional fleet is now equipped, so many ORD Express flights already have it. Mainline narrowbody installs (737, A321neo) are ramping through 2026; United expects Starlink on about 61% of its flights by the end of 2026 and fleet-wide by the end of 2027. Check your specific tail number on The Blue Board's Fleet tab to see if your aircraft has Starlink.`
    },
    {
      "question": "What causes the most delays at ORD for United?",
      "answer": "Chicago O'Hare is susceptible to weather-related delays year-round — thunderstorms and wind shear in summer, snow and ice in winter. ORD's parallel runway configuration can reduce capacity in low-visibility conditions. Ground delay programs (GDPs) and ground stops issued by the FAA are common during severe weather, and ripple effects from East Coast congestion (especially EWR and JFK) frequently impact ORD operations. The Blue Board's rule-based delay risk score weighs weather, FAA programs, hub on-time performance, and inbound aircraft position to predict delays before they happen, with an AI-written explanation of what is driving it."
    }
  ],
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
  "subtitle": "United's largest hub · about 640 daily departures · Terminal 1 (B & C) · Terminal 2 (Express)",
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
  "contentHtml": `\n  <!-- Dive Deep -->\n  <div class=\"section\">\n    <h2>Dive Deep at The Blue Board</h2>\n    <p><strong>The Blue Board</strong> is the only real-time operations dashboard built specifically for United Airlines passengers. Live flight tracking, delay risk scores with AI-written explanations, inbound aircraft tracking, Starlink WiFi status, and IROPS monitoring, updated in real-time.</p>\n    <p>This page gives you the overview — but the real action is on the dashboard. Track every United flight at ORD in real time, set up flight watch alerts, check equipment swaps, and monitor weather radar overlaid on the live map.</p>\n    <div style=\"display:flex;flex-wrap:wrap;gap:10px;margin-top:12px\">\n      <a class=\"cta\" href=\"/?hub=ord\" style=\"margin:0\">🗺️ Live ORD Map</a>\n      <a class=\"cta\" href=\"/?tab=schedule&hub=ord\" style=\"margin:0\">📋 ORD Schedules</a>\n      <a class=\"cta\" href=\"/?tab=fleet&filter=starlink\" style=\"margin:0\">📡 Starlink Fleet</a>\n      <a class=\"cta\" href=\"/?tab=irops&hub=ord\" style=\"margin:0\">⚠️ IROPS Monitor</a>\n    </div>\n  </div>\n\n  <!-- Hub Overview -->\n  <div class=\"section\">\n    <h2 id=\"overview\">Hub Overview</h2>\n    <p>Chicago O'Hare International Airport is <strong>United Airlines' largest hub</strong> and the backbone of its domestic network. With about 640 daily departures on its late-September 2026 schedule (more at the summer peak), ORD connects to about 180 nonstop destinations across the United States, Canada, Europe, Asia, and Latin America.</p>\n    <p>United operates primarily from <strong>Terminal 1</strong>, occupying Concourses B and C, with United Club lounges in both concourses (Concourse B mezzanine near B6, Concourse C near C16) and a <strong>United Polaris lounge</strong> in Terminal 1, Concourse C near gate C18 (reopened in April 2025 after a renovation that made it roughly 50% larger) for premium international travelers. United Express regional partners (GoJet, Mesa, Republic, SkyWest) operate from Terminal 2, Concourses E and F.</p>\n\n    <div class=\"highlight-box\">\n      <strong>ORD by the numbers:</strong> ~640 daily departures (late-September 2026 schedule) · ~180 destinations · 2 terminals · 8 runways (most in the world) · Chicago hub since 1927 (originally Midway); O'Hare operations began ~1955 · United's global headquarters\n    </div>\n\n\n    <div class=\"highlight-box highlight-warn\">\n      <span id=\"construction\"></span><strong>⚠️ Construction Alert:</strong> The City of Chicago's <a href=\"https://ord21.com/Pages/ORDNext.aspx\" target=\"_blank\" rel=\"noopener noreferrer\">ORDNext</a> program (budget ~$8.8B) is actively under construction. The new 19-gate Concourse D satellite is on schedule for late 2028; a new Concourse E broke ground on November 17, 2026, and its first 14 gates are expected to open in 2030; the O'Hare Global Terminal that replaces Terminal 2 is built 2029–2033; and Concourse E's final 10 gates wrap the program in 2034. Expect ongoing construction impacts around the terminal core for years.\n    </div>\n\n    <h3>Key Routes from ORD</h3>\n    <ul>\n      <li><strong>Domestic:</strong> SFO, LAX, DEN, EWR, IAD, IAH — all major United hub connections</li>\n      <li><strong>Transatlantic &amp; Middle East:</strong> LHR, FRA, CDG, MUC, FCO, DUB, ZRH, plus TLV (resumed October 24, 2026, four times weekly)</li>\n      <li><strong>Pacific:</strong> HND, plus NRT (daily 787, launched Oct 24, 2026) — nonstop widebody service</li>\n      <li><strong>Latin America:</strong> CUN, SJD, MEX, GRU, SJU</li>\n    </ul>\n  </div>\n\n  <!-- Delay Patterns -->\n  <div class=\"section\">\n    <h2 id=\"delay-patterns\">Delay Patterns at ORD</h2>\n    <p>O'Hare is one of the most delay-prone airports in the United States due to its geography and traffic volume. Understanding typical disruption patterns helps set expectations:</p>\n\n    <h3>Summer (Jun–Aug)</h3>\n    <p>Thunderstorms and convective weather are the primary driver of delays. Ground delay programs (GDPs) and ground stops can cascade across the network. Afternoon and evening departures are most affected. The FAA also capped O'Hare at 2,708 scheduled operations a day from June 2 to October 24, 2026 (extended through October 30, 2027), so United cut more than 100 daily departures from its summer plan — to about 650 a day from the 780 it had scheduled. Thinning the peak-hour bank should ease some congestion, but a canceled-in-advance flight is still a flight you can't take.</p>\n\n    <h3>Winter (Dec–Feb)</h3>\n    <p>Snow, ice, and low-visibility conditions reduce runway capacity. De-icing adds time to departures. ORD's parallel runway configuration is particularly sensitive to crosswinds during winter storms.</p>\n\n    <h3>Year-Round</h3>\n    <p>East Coast congestion — especially at Newark (EWR) and JFK — frequently ripples westward, causing inbound delays at ORD. Late-evening flights are often affected by cumulative delays from earlier in the day.</p>\n\n    <div class=\"highlight-box\">\n      <strong>Tip:</strong> Morning departures (before 10 AM) consistently have the best on-time performance at ORD. If you have flexibility, book early.\n    </div>\n  </div>\n\n  <!-- Starlink -->\n  <div class=\"section\">\n    <h2 id=\"starlink\">Starlink WiFi at ORD</h2>\n    <p>United Airlines is equipping its fleet with <strong>Starlink satellite internet</strong> — the fastest WiFi ever offered on a commercial airline, and <strong>free for all MileagePlus members, gate-to-gate</strong>. As of ${STARLINK_AS_OF}, ${STARLINK_EQUIPPED_LABEL} United aircraft are equipped (about ${STARLINK_FLEET_SHARE_PCT}% of the combined fleet). United Express regional jets led the rollout — Embraer 175s first, starting May 2025 — and over half the regional fleet is now equipped, so many ORD-based Express flights already have it.</p>\n    <p>Mainline is catching up fast: the first mainline Starlink aircraft was a Boeing 737-800 (first flight Oct 15, 2025, EWR→IAH), and narrowbody installs (737, A321neo) are ramping through 2026. The first widebody (777) entered transatlantic service on June 22, 2026, with the entire widebody fleet expected by summer 2027; United expects Starlink on about 61% of its flights by the end of 2026 and fleet-wide by the end of 2027.</p>\n    <p>Use <a href=\"/?tab=fleet&filter=starlink\">The Blue Board's Fleet tab</a> to check if your specific aircraft has Starlink. You can search by tail number, flight number, or aircraft type.</p>\n\n    <div class=\"highlight-box\">\n      <strong>How to check:</strong> Look up your flight on The Blue Board → check the aircraft details panel → look for \"Starlink\" in the WiFi field. Equipped aircraft show <span class=\"starlink-on\">● Starlink</span>.\n    </div>\n  </div>\n\n  <!-- FAQ (visible, matches schema) -->\n  <div class=\"section\">\n    <h2 id=\"faq\">Frequently Asked Questions</h2>\n\n    <h3>Is United Airlines delayed at ORD today?</h3>\n    <p>Check the departures board near the top of this page for the next United departures with their delays, plus today's on-time share and cancellations; it says what time its data is from. For flight-level detail, <a href=\"/?hub=ord\">open ORD on The Blue Board</a> to see every flight in real time.</p>\n\n    <h3>What terminal is United at O'Hare?</h3>\n    <p>United mainline flights operate from Terminal 1 (Concourses B and C). United Express regional flights use Terminal 2 (Concourses E and F). Both terminals have United Club lounges and are connected airside via the underground tunnel.</p>\n\n    <h3>How many United flights depart from ORD daily?</h3>\n    <p>About 640 daily departures on the late-September 2026 schedule (more at the summer peak), making ORD United's busiest hub by flight volume — ahead of Denver (DEN) and Houston (IAH). The FAA's 2026 cap on O'Hare operations cut United's summer plan from about 780 daily departures to about 650.</p>\n\n    <h3>Which United planes at ORD have Starlink WiFi?</h3>\n    <p>Starlink is free for all MileagePlus members, gate-to-gate. As of ${STARLINK_AS_OF}, ${STARLINK_EQUIPPED_LABEL} United aircraft are equipped (~${STARLINK_FLEET_SHARE_PCT}% of the combined fleet) — United Express regional jets led the rollout (Embraer 175s first, from May 2025), and mainline narrowbody installs (737, A321neo) are ramping through 2026 — United expects Starlink on about 61% of its flights by year-end and fleet-wide by the end of 2027. Check <a href=\"/?tab=fleet&filter=starlink\">the Fleet tab</a> for the latest count and specific tail numbers.</p>\n  </div>`
};
