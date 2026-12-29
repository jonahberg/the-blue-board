import { STARLINK_ROSTER_AS_OF, starlinkForType } from '../starlink-facts.js';

/** Build-time Starlink join (roster × fleet DB) for this type — see src/data/starlink-facts.js. */
const SL = starlinkForType('737 MAX 9');

export const _737_max_9 = {
  "slug": "737-max-9",
  "typeCode": "737 MAX 9",
  "displayName": "Boeing 737 MAX 9",
  "manufacturer": "Boeing",
  "family": "Boeing 737",
  "count": 197,
  "bodyType": "narrowbody",
  "deliveryRange": "2018–2026",
  "role": "Domestic / Short-haul",
  "seatConfig": {
    "total": "179",
    "cabins": [
      {
        "name": "First",
        "seats": 20,
        "cssClass": "cabin-first"
      },
      {
        "name": "Economy Plus",
        "seats": 45,
        "cssClass": "cabin-ep"
      },
      {
        "name": "Economy",
        "seats": 114,
        "cssClass": "cabin-y"
      }
    ],
    "hasPolaris": false,
    "hasPremiumPlus": false,
    "hasFirst": true
  },
  "primaryWifi": "Viasat Ka-Band",
  "ifeType": "AVOD seatback",
  "seatPower": "110V AC",
  "aircraftSchema": {
    "manufacturer": "The Boeing Company",
    "model": "737 MAX 9",
    "bodyType": "Narrow-body",
    "engines": "2x CFM LEAP-1B",
    "range": "3,550 nmi (6,570 km)",
    "cruiseSpeed": "Mach 0.79",
    "wingspan": "35.9 m (118 ft)",
    "length": "42.2 m (138 ft)"
  },
  "title": "United 737 MAX 9 Seat Map, Wi-Fi & Entertainment",
  "description": "United’s 179-seat 737 MAX 9 has 20 First seats. Check the seat map, Wi-Fi and seatback screens by tail number in our registry of {count} aircraft.",
  "keywords": "United Airlines 737 MAX 9, United 737 MAX 9 seat map, largest 737 MAX 9 operator, United 737 MAX 10, United 737 MAX 9 WiFi, UA 737 MAX 9",
  "ogTitle": "United 737 MAX 9 Seat Map, Wi-Fi & Entertainment · {count} aircraft",
  "ogDescription": "United’s 179-seat 737 MAX 9 has 20 First seats. Check the seat map, Wi-Fi and seatback screens by tail number in our registry of {count} aircraft.",
  "ogImageAlt": "The Blue Board — United Airlines Boeing 737 MAX 9 Fleet",
  "twitterTitle": "United 737 MAX 9 Seat Map, Wi-Fi & Entertainment · {count} aircraft",
  "twitterDescription": "United’s 179-seat 737 MAX 9 has 20 First seats. Check the seat map, Wi-Fi and seatback screens by tail number in our registry of {count} aircraft.",
  "breadcrumbName": "Boeing 737 MAX 9",
  "faqSchema": [
    {
      "question": "How many Boeing 737 MAX 9 aircraft does United Airlines have?",
      "answer": "The Blue Board lists 197 Boeing 737 MAX 9 aircraft as of December 29, 2026. United began taking deliveries in 2018."
    },
    {
      "question": "What is the seat configuration on United's 737 MAX 9?",
      "answer": "179 passengers: 20 First Class (2-2), 45 Economy Plus (3-3), 114 Economy (3-3). A small number have 48 E+ and 111 Y."
    },
    {
      "question": "Does the United 737 MAX 9 have WiFi?",
      "answer": `Yes. Most fly with Viasat Ka-band satellite WiFi, gate-to-gate, and United's free Starlink WiFi — free for MileagePlus members — has begun reaching the MAX 9: ${SL.equipped} of the ${SL.total} had it as of ${STARLINK_ROSTER_AS_OF}.`
    },
    {
      "question": "Does the United 737 MAX 9 have seatback screens?",
      "answer": "Most do. Newer MAX 9s arrive factory-fit with United's Signature Interior (4K seatback screens, Bluetooth audio, power, larger bins) — while 12 earlier aircraft use personal-device entertainment."
    },
    {
      "question": "Is United the largest Boeing 737 MAX 9 operator?",
      "answer": "Yes — United flies the world's largest fleet of 737 MAX 9s. It is also the largest customer for the larger Boeing 737 MAX 10, which the FAA certified on October 20, 2026; as of its September 30, 2026 quarterly filing, United expected no MAX 10 deliveries in 2026 and 19 in 2027."
    },
    {
      "question": "What routes does United fly the 737 MAX 9 on?",
      "answer": "Domestic routes from Denver (DEN), Chicago O'Hare (ORD), Houston (IAH) and Newark (EWR), plus Mexico and Caribbean leisure destinations."
    }
  ],
  "headerTitle": "United Airlines <span class=\"type-badge\">737 MAX 9</span> Seat Map, Wi-Fi & Entertainment",
  "seatMapUrl": "https://www.united.com/en/us/fly/company/aircraft/boeing-737-max-9.html",
  "subtitle": "The 179-seat MAX 9 has 20 First seats in pairs and six seats per row in Economy. Most planes have seatback screens. Wi-Fi and entertainment vary by tail number.",
  "jumpNav": [
    {
      "href": "#seat-config",
      "label": "Cabin layout"
    },
    {
      "href": "#overview",
      "label": "Overview"
    },
    {
      "href": "#specs",
      "label": "Specs"
    },
    {
      "href": "#wifi",
      "label": "WiFi & IFE"
    },
    {
      "href": "#routes",
      "label": "Routes"
    },
    {
      "href": "#registry",
      "label": "Aircraft List"
    },
    {
      "href": "#faq",
      "label": "FAQ"
    },
    {
      "href": "#all-types",
      "label": "All Types"
    }
  ],
  "contentHtml": `<div class=\"section\"><h2 id=\"seat-config\">Cabin layout</h2><p>Most MAX 9s have 45 Economy Plus and 114 Economy seats. Some have 48 and 111. Check your reservation for the layout on your flight.</p><table class=\"config-table\"><thead><tr><th>Cabin</th><th>Seats</th><th>Layout</th><th>Pitch</th></tr></thead><tbody><tr><td><strong>First</strong></td><td>20</td><td>2-2</td><td>37–38\"</td></tr><tr><td><span class=\"cabin-tag cabin-ep\">Economy Plus</span></td><td>45</td><td>3-3</td><td>34\"</td></tr><tr><td>Economy</td><td>114</td><td>3-3</td><td>30\"</td></tr></tbody></table></div><div class=\"section\"><h2 id=\"overview\">Overview</h2><p>The <strong>Boeing 737 MAX 9</strong> is one of the newest narrowbody aircraft in United's fleet — and, at <strong>197 aircraft</strong> delivered between 2018 and 2026, the <strong>world's largest 737 MAX 9 fleet</strong>. Newer aircraft arrive factory-fit with United's <strong>Signature Interior</strong> (4K seatback screens, Bluetooth audio, power at every seat, larger overhead bins), and CFM LEAP-1B engines deliver improved fuel efficiency and lower noise. United is also the largest customer for the larger <strong>Boeing 737 MAX 10</strong>, which the FAA certified on October 20, 2026; as of its September 30, 2026 quarterly filing, United expected no MAX 10 deliveries in 2026 and 19 in 2027, and 26 more MAX 9s in 2027.</p><p>United deploys the MAX 9 from hubs like <a href=\"/hubs/den\">Denver (DEN)</a>, <a href=\"/hubs/ord\">Chicago O'Hare (ORD)</a>, <a href=\"/hubs/iah\">Houston (IAH)</a>, and <a href=\"/hubs/ewr\">Newark (EWR)</a>.</p><div class=\"highlight-box\"><strong>Key facts:</strong> 197 aircraft · 179 seats · World's largest MAX 9 fleet · Signature Interior · Deliveries continuing into 2027</div></div><div class=\"section\"><h2 id=\"wifi\">WiFi & In-Flight Entertainment</h2><p>Most fly with <strong>Viasat Ka-band WiFi</strong> gate-to-gate; at least 176 have AVOD seatback screens and 12 earlier aircraft use personal-device entertainment, with <strong>110V AC power</strong> at every seat. United's <strong>free Starlink WiFi</strong> — free for MileagePlus members — has begun reaching the MAX 9: ${SL.equipped} of the ${SL.total} had it as of ${STARLINK_ROSTER_AS_OF}.</p></div><div class=\"section\"><h2 id=\"routes\">Routes & Hubs</h2><ul><li><a href=\"/hubs/den\">Denver (DEN)</a> — Western U.S. domestic</li><li><a href=\"/hubs/ord\">Chicago (ORD)</a> — Midwest and East Coast</li><li><a href=\"/hubs/iah\">Houston (IAH)</a> — Southern U.S. and Mexico</li><li><a href=\"/hubs/ewr\">Newark (EWR)</a> — East Coast and Caribbean</li></ul><h3>Related Aircraft</h3><p>Other 737s: <a href=\"/fleet/737-max-8\">MAX 8</a> (123), <a href=\"/fleet/737-800\">737-800</a> (141), <a href=\"/fleet/737-900er\">737-900ER</a> (136), <a href=\"/fleet/737-900\">737-900</a> (12), <a href=\"/fleet/737-700\">737-700</a> (40).</p></div>`
};
