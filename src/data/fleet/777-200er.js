import { STARLINK_ROSTER_AS_OF, starlinkForType } from '../starlink-facts.js';

/** Build-time Starlink join (roster × fleet DB) for this type — see src/data/starlink-facts.js. */
const SL = starlinkForType('777-200ER');

export const _777_200er = {
  "slug": "777-200er",
  "typeCode": "777-200ER",
  "displayName": "Boeing 777-200ER",
  "manufacturer": "Boeing",
  "family": "Boeing 777",
  "count": 55,
  "bodyType": "widebody",
  "deliveryRange": "1997–2010",
  "role": "Long-haul International",
  "seatConfig": {
    "total": "276",
    "cabins": [
      {
        "name": "Polaris Business",
        "seats": 50,
        "cssClass": "cabin-polaris"
      },
      {
        "name": "Premium Plus",
        "seats": 24,
        "cssClass": "cabin-pp"
      },
      {
        "name": "Economy Plus",
        "seats": 46,
        "cssClass": "cabin-ep"
      },
      {
        "name": "Economy",
        "seats": 156,
        "cssClass": "cabin-y"
      }
    ],
    "hasPolaris": true,
    "hasPremiumPlus": true,
    "hasFirst": false
  },
  "primaryWifi": "Satellite Ku-Band (Starlink rollout underway)",
  "ifeType": "AVOD + Personal Device",
  "seatPower": "110V AC",
  "aircraftSchema": {
    "manufacturer": "The Boeing Company",
    "model": "777-200ER",
    "bodyType": "Wide-body",
    "engines": "2x PW4090 or GE90-94B (mixed fleet)",
    "range": "7,065 nmi (13,084 km)",
    "cruiseSpeed": "Mach 0.84",
    "wingspan": "60.9 m (200 ft)",
    "length": "63.7 m (209 ft)"
  },
  "title": "United 777-200ER: {count} Aircraft & Seat Map",
  "description": "United's {count} Boeing 777-200ERs anchor long-haul international with 50 Polaris lie-flats: a mixed Pratt & GE fleet that led United's Starlink rollout.",
  "keywords": "United Airlines 777-200ER, United 777-200ER seat map, United 777-200ER Polaris, United 777-200ER engines, United 777-200ER Starlink, UA 777-200ER",
  "ogTitle": "United Airlines 777-200ER — {count} Aircraft, Polaris Long-Haul Fleet",
  "ogDescription": "United's {count} Boeing 777-200ERs: a 276-seat international layout with 50 Polaris lie-flats, a mixed Pratt & GE fleet leading United's Starlink widebody rollout.",
  "ogImageAlt": "The Blue Board — United Airlines Boeing 777-200ER Fleet",
  "twitterTitle": "United Airlines 777-200ER — {count} Aircraft, Polaris Long-Haul Fleet",
  "twitterDescription": "United's {count} Boeing 777-200ERs. 276 seats · 50 Polaris lie-flats · mixed Pratt/GE fleet · long-haul international. Seat map, WiFi & Starlink status.",
  "breadcrumbName": "Boeing 777-200ER",
  "faqSchema": [
    {
      "question": "How many Boeing 777-200ER aircraft does United Airlines have?",
      "answer": "United operates 55 Boeing 777-200ERs, delivered 1997–2010 — its workhorse widebody for long-haul international routes."
    },
    {
      "question": "Does the United 777-200ER have Polaris business class?",
      "answer": "Yes. 51 of the 55 have 50 Polaris lie-flat seats in a 1-2-1 layout with direct aisle access. The remaining 4 keep an older high-density domestic configuration."
    },
    {
      "question": "What is the seat configuration on United's 777-200ER?",
      "answer": "The international layout (51 aircraft) seats 276: 50 Polaris (1-2-1), 24 Premium Plus, 46 Economy Plus, and 156 Economy. Four aircraft have a 362-seat domestic layout with 32 seats in First."
    },
    {
      "question": "What engines power United's 777-200ER?",
      "answer": "It is a mixed fleet. Roughly 33 legacy-United jets use the Pratt & Whitney PW4090, while about 22 ex-Continental jets use the GE90-94B. The GE-powered jets were unaffected by the 2021 PW4000 airworthiness directive and kept flying while the Pratt-powered jets were temporarily grounded."
    },
    {
      "question": "What routes does United fly the 777-200ER on?",
      "answer": "Long-haul international from Newark (EWR), San Francisco (SFO), Washington Dulles (IAD), and Houston (IAH), plus premium transcontinental 'domestic Polaris' flights."
    },
    {
      "question": "Does the United 777-200ER have Premium Plus?",
      "answer": "Yes. The 51 international-configured aircraft each have 24 Premium Plus premium-economy seats with extra width, legroom, and enhanced service."
    }
  ],
  "headerTitle": "United Airlines <span class=\"type-badge\">777-200ER</span>",
  "subtitle": "55 aircraft · 276 seats on international aircraft · 362 on domestic aircraft",
  "jumpNav": [
    {
      "href": "#overview",
      "label": "Overview"
    },
    {
      "href": "#seat-config",
      "label": "Seat Config"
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
  "contentHtml": `<div class=\"section\"><h2 id=\"overview\">Overview</h2><p>The <strong>Boeing 777-200ER</strong> is United's workhorse widebody — <strong>55 aircraft</strong> flying long-haul international routes. 51 of them carry <strong>Polaris lie-flat business class</strong> in a 1-2-1 layout with direct aisle access, plus Premium Plus premium economy. It is a <strong>mixed-engine fleet</strong>: roughly 33 legacy-United jets use the Pratt & Whitney PW4090, while about 22 ex-Continental jets use the GE90-94B — the GE jets kept flying through the 2021 PW4000 grounding that temporarily parked the Pratt-powered aircraft.</p><div class=\"highlight-box\"><strong>Key facts:</strong> 55 aircraft · 50 Polaris seats · 24 Premium Plus · long-haul international · mixed Pratt PW4090 / GE90-94B engines</div></div><div class=\"section\"><h2 id=\"seat-config\">Seat Configuration</h2><table class=\"config-table\"><thead><tr><th>Config</th><th>Count</th><th><span class=\"cabin-tag cabin-polaris\">Polaris / First</span></th><th><span class=\"cabin-tag cabin-pp\">Prem+</span></th><th><span class=\"cabin-tag cabin-ep\">E+</span></th><th>Y</th><th>Total</th></tr></thead><tbody><tr><td>International</td><td>51</td><td>50</td><td>24</td><td>46</td><td>156</td><td>276</td></tr><tr><td>Domestic (legacy)</td><td>4</td><td>32 First</td><td>—</td><td>124</td><td>206</td><td>362</td></tr></tbody></table></div><div class=\"section\"><h2 id=\"wifi\">WiFi & In-Flight Entertainment</h2><p>${SL.equipped} of the ${SL.total} had United's <strong>free Starlink WiFi</strong> as of ${STARLINK_ROSTER_AS_OF}; the rest offer <strong>Ku-band satellite WiFi</strong>. All have seatback AVOD plus personal-device entertainment and <strong>110V AC power</strong>. United's 777 fleet led the airline's widebody <strong>Starlink</strong> rollout: the first widebody Starlink flight was UA14 from <a href=\"/hubs/ewr\">Newark (EWR)</a> to London Heathrow on June 22, 2026 — United's first transatlantic Starlink service. Starlink is free for MileagePlus members, and United aims to equip its entire widebody fleet by summer 2027.</p></div><div class=\"section\"><h2 id=\"routes\">Routes & Hubs</h2><ul><li><a href=\"/hubs/ewr\">Newark (EWR)</a> — transatlantic to Europe and the Middle East</li><li><a href=\"/hubs/sfo\">San Francisco (SFO)</a> — transpacific to Asia</li><li><a href=\"/hubs/iad\">Washington Dulles (IAD)</a> — Europe and beyond</li><li><a href=\"/hubs/iah\">Houston (IAH)</a> — South America</li></ul><p>A handful also fly premium transcontinental \"domestic Polaris\" service, and the type has a range of about 7,065–7,700 nautical miles.</p><h3>Related Aircraft</h3><p><a href=\"/fleet/777-300er\">777-300ER</a> (22) is United's flagship. <a href=\"/fleet/777-200\">777-200</a> (19) is the older domestic variant.</p></div>`
};
