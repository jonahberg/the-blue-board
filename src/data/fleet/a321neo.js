import { fleetSources } from '../fleet-report.js';
import { STARLINK_EQUIPPED_LABEL, STARLINK_EQUIPPED_SCOPE, STARLINK_AS_OF, STARLINK_ROSTER_AS_OF, starlinkForType } from '../starlink-facts.js';

/** Build-time Starlink join (roster × fleet DB) for this type — see src/data/starlink-facts.js. */
const SL = starlinkForType('A321neo');

export const a321neo = {
  "slug": "a321neo",
  "typeCode": "A321neo",
  "displayName": "Airbus A321neo",
  "manufacturer": "Airbus",
  "family": "Airbus A320 Family",
  "count": 79,
  "bodyType": "narrowbody",
  "deliveryRange": "2023–2026",
  "role": "Domestic / Medium-haul",
  "seatConfig": {
    "total": "200",
    "cabins": [
      {
        "name": "First",
        "seats": 20,
        "cssClass": "cabin-first"
      },
      {
        "name": "Economy Plus",
        "seats": 57,
        "cssClass": "cabin-ep"
      },
      {
        "name": "Economy",
        "seats": 123,
        "cssClass": "cabin-y"
      }
    ],
    "hasPolaris": false,
    "hasPremiumPlus": false,
    "hasFirst": true
  },
  "primaryWifi": "Viasat Ka-band (Starlink rollout underway)",
  "ifeType": "Signature Interior (4K seatback)",
  "seatPower": "110V AC",
  "aircraftSchema": {
    "manufacturer": "Airbus S.A.S.",
    "model": "A321neo",
    "bodyType": "Narrow-body",
    "engines": "2x Pratt & Whitney PW1100G",
    "range": "4,000 nmi (7,400 km)",
    "cruiseSpeed": "Mach 0.78",
    "wingspan": "35.8 m (117 ft)",
    "length": "44.5 m (146 ft)"
  },
  "title": "United A321neo: {count} Aircraft & Seat Map",
  "description": "United's {count} Airbus A321neos: seat map, cabins, WiFi and IFE. Its newest narrowbody — now including the long-range A321XLR with lie-flat Polaris suites.",
  "keywords": "United Airlines A321neo, United A321neo seat map, United A321neo configuration, United A321XLR, United A321neo WiFi, UA A321neo",
  "ogTitle": "United Airlines Airbus A321neo — {count} Aircraft + the New A321XLR",
  "ogDescription": "United's {count} A321neos: seat maps, cabins, WiFi and IFE — plus the new long-range A321XLR with lie-flat United Polaris suites.",
  "ogImageAlt": "The Blue Board — United Airlines Airbus A321neo Fleet",
  "twitterTitle": "United Airlines Airbus A321neo — {count} Aircraft + the New A321XLR",
  "twitterDescription": "United's {count} A321neos — seat maps, cabins, WiFi and IFE. Plus the new long-range A321XLR with lie-flat Polaris suites.",
  "breadcrumbName": "Airbus A321neo",
  "faqSchema": [
    {
      "question": "How many Airbus A321neo aircraft does United Airlines have?",
      "answer": "The Blue Board lists 79 aircraft as of December 29, 2026 — including the first 3 long-range A321XLRs — delivered from 2023 onward; as of September 30, 2026 United expected 3 more A321neos and 2 more A321XLRs by year-end, then 5 and 15 in 2027. It's the newest and most fuel-efficient narrowbody in United's fleet."
    },
    {
      "question": "What is the seat configuration on United's A321neo?",
      "answer": "The standard domestic cabin seats 200 people, with 20 in First, 57 in Economy Plus and 123 in Economy. The Coastliner seats 161 and the long-range A321XLR seats 150."
    },
    {
      "question": "Which United flights get the A321 Coastliner?",
      "answer": "United scheduled full Coastliner service for January 7, 2027 between Newark and both Los Angeles and San Francisco. Check each flight for 20 lie-flat Polaris seats, 12 Premium Plus seats and 129 economy seats."
    },
    {
      "question": "Does the United A321neo have seatback screens?",
      "answer": "Yes. Every A321neo arrives factory-fit with United's Signature Interior — 4K Panasonic seatback screens at every seat, Bluetooth audio, power and larger overhead bins."
    },
    {
      "question": "Does the United A321neo have WiFi?",
      "answer": `Yes. United's free Starlink WiFi (free for MileagePlus members) had reached ${SL.equipped} of the ${SL.total} as of ${STARLINK_ROSTER_AS_OF}; the rest carry Viasat Ka-band WiFi until their install.`
    },
    {
      "question": "What is the Airbus A321XLR and how is it different from the A321neo?",
      "answer": "The A321XLR is a new long-range version of the A321neo. United took delivery of its first in June 2026 and debuted it in domestic service in September 2026, starting with Washington Dulles–San Diego; it is United's first single-aisle jet with lie-flat United Polaris business suites (20) and Premium Plus (12) in a 150-seat, four-cabin layout. Powered by the same Pratt & Whitney PW1100G family, it's replacing the Boeing 757-200 on long, thin routes; its first transatlantic flights, Washington Dulles to Dublin and Amsterdam, began on December 1, 2026."
    },
    {
      "question": "What makes the A321neo special?",
      "answer": "It's United's newest narrowbody: Signature Interior at every seat, Viasat/Starlink WiFi, power throughout, and PW1100G engines that are 15–20% more fuel-efficient than the previous generation. It's replacing the older A319 and A320."
    }
  ],
  "headerTitle": "United Airlines <span class=\"type-badge\">A321neo</span>",
  "subtitle": "79 in the registry · 200 standard seats · 161 Coastliner · 150 XLR",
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
      "href": "#coastliner",
      "label": "Coastliner"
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
      "href": "#a321xlr",
      "label": "A321XLR"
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
  "contentHtml": `<div class=\"section\"><h2 id=\"overview\">Overview</h2><p>The <strong>Airbus A321neo</strong> is the <strong>newest narrowbody</strong> in United's fleet — <strong>79 aircraft</strong> (including the first 3 A321XLRs) with deliveries continuing into 2027, arriving in United's 100th-anniversary year. It's the capacity replacement for the older <a href=\"/fleet/a319\">A319</a> and <a href=\"/fleet/a320\">A320</a>, adding seats and range while burning 15–20% less fuel thanks to Pratt & Whitney PW1100G (GTF) engines.</p><p>Every A321neo rolls off the line with United's <strong>Signature Interior</strong>: 4K Panasonic seatback screens at every seat, Bluetooth audio, power at every seat, LED mood lighting and larger overhead bins — the most consistent cabin in the narrowbody fleet.</p><div class=\"highlight-box\"><strong>Key facts:</strong> 79 in the December 29 registry · 200 seats in the standard layout · Factory-fit Signature Interior · 4K seatback screens at every seat · Starlink rollout underway · PW1100G engines · Deliveries continuing into 2027</div></div><div class=\"section\"><h2 id=\"seat-config\">Standard Seat Configuration</h2><table class=\"config-table\"><thead><tr><th>Cabin</th><th>Seats</th><th>Layout</th><th>Pitch</th></tr></thead><tbody><tr><td><strong>First</strong></td><td>20</td><td>2-2</td><td>37–38\"</td></tr><tr><td><span class=\"cabin-tag cabin-ep\">Economy Plus</span></td><td>57</td><td>3-3</td><td>34\"</td></tr><tr><td>Economy</td><td>123</td><td>3-3</td><td>30\"</td></tr></tbody></table></div><div class=\"section\"><h2 id=\"coastliner\">Coastliner or XLR?</h2><p>Look at the seat map before booking. Both versions have 20 lie-flat Polaris seats and 12 Premium Plus seats. The <strong>Coastliner</strong> has 129 economy seats for a total of 161. United plans to fly it between Newark and both Los Angeles and San Francisco, with the <a href="${fleetSources.coastliner}">full schedule starting January 7, 2027</a>. A few flights may operate earlier.</p><p>The <strong>150-seat XLR</strong> has 118 economy seats including Economy Plus. United <a href="${fleetSources.xlr}">started transatlantic XLR service</a> from Washington Dulles to Amsterdam and Dublin on December 1. The aircraft assigned to a flight can change. Check the seat selector again before departure.</p></div><div class=\"section\"><h2 id=\"wifi\">WiFi & In-Flight Entertainment</h2><p>Every A321neo pairs its <strong>Signature Interior</strong> — 4K seatback screens, Bluetooth audio and 110V power at every seat — with fast WiFi: United's free <strong>Starlink</strong> WiFi (free for MileagePlus members) had reached ${SL.equipped} of the ${SL.total} as of ${STARLINK_ROSTER_AS_OF}, and the rest carry <strong>Viasat Ka-band</strong> until their install — part of an upgrade that had equipped ${STARLINK_EQUIPPED_LABEL} aircraft (${STARLINK_EQUIPPED_SCOPE} combined) by ${STARLINK_AS_OF} and is due to reach the whole fleet by the end of 2027.</p></div><div class=\"section\"><h2 id=\"a321xlr\">The A321XLR — United's New Long-Range Single-Aisle</h2><p>The <strong>Airbus A321XLR</strong> is the long-range member of the A321neo family, and United took delivery of its first (N64321) in <strong>June 2026</strong>. It debuted in domestic service in <strong>September 2026</strong>, scheduled first on Washington Dulles–San Diego from September 9 and Dulles–Los Angeles from October 1, and began transatlantic flying on <strong>December 1, 2026</strong>. It's the airline's first single-aisle jet to offer lie-flat <strong>United Polaris</strong> business suites (20) alongside <strong>Premium Plus</strong> (12), in a four-cabin, 150-seat layout — powered by the same Pratt & Whitney PW1100G family as the standard A321neo. These are United's new standard lie-flat Polaris suites, not the larger Polaris Studio that is exclusive to the <a href=\"/fleet/787-9-dreamliner\">Boeing 787-9</a>.</p><p>United is using the A321XLR to replace the retiring <a href=\"/fleet/757-200\">Boeing 757-200</a> on long, thin routes and to open markets a single-aisle jet previously couldn't serve — the first transatlantic routes, <a href=\"/hubs/iad\">Washington Dulles (IAD)</a>–Amsterdam and Dulles–Dublin, began on December 1, 2026. As of its September 30, 2026 quarterly filing, United expected 2 more A321XLR deliveries in the last three months of 2026 and 15 in 2027; the third XLR, N64324, was registered in October 2026.</p><div class=\"highlight-box\"><strong>Why it matters:</strong> the A321XLR gives United transatlantic and Latin American reach from a fuel-efficient narrowbody, extending the A321neo family into the long, thin routes once flown by the Boeing 757.</div></div><div class=\"section\"><h2 id=\"routes\">Routes & Hubs</h2><p>The standard A321neo flies domestic and medium-haul routes from every United hub — including <a href=\"/hubs/ord\">Chicago (ORD)</a>, <a href=\"/hubs/den\">Denver (DEN)</a>, <a href=\"/hubs/iah\">Houston (IAH)</a> and <a href=\"/hubs/ewr\">Newark (EWR)</a> — with the range for coast-to-coast and longer transcontinental flying. The long-range A321XLR extends the family to transatlantic and Latin American routes.</p><h3>Related Aircraft</h3><p><a href=\"/fleet/a319\">A319</a> (66) and <a href=\"/fleet/a320\">A320</a> (63) are the older A320-family jets the A321neo is replacing.</p></div>`
};
