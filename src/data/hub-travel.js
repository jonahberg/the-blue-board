// Static passenger guidance only. Keep these notes separate from gate and schedule feeds.
// This module also feeds /hubs in Markdown, so it must not import the bundled JSON rosters.
export const TRAVEL_REVIEW = 'December 26, 2026';
// Airport announcements provide planned frequencies. Local coverage confirms the actual launch.
export const CARTAGENA_LAUNCH = 'https://caracol.com.co/2026/12/17/united-airlines-inauguro-vuelos-directos-entre-cartagena-washington-y-houston/';
export const UNITED_2027 = 'https://united.mediaroom.com/2026-08-25-United-Adds-10-International-Cities-for-2027-Largest-Expansion-in-Airlines-History';

export const hubTravel = {
  ord: {
    heading: "Changing terminals at O'Hare",
    text: 'After a domestic arrival, you can walk between Terminals 1, 2 and 3 without leaving security. For a same-day connection to Terminal 5, the Terminal 1 transfer bus stop has moved from B1 to C18B during construction. Have your onward boarding pass ready.',
    label: "O'Hare transfer bus stops",
    url: 'https://www.flychicago.com/ohare/tofrom/connecting/pages/default.aspx',
  },
  den: {
    heading: 'Finding your gate at Denver',
    text: 'United uses both Concourses A and B. Check the letter on your boarding pass before boarding the train. For check-in, head to the west side of Level 6 in the main terminal.',
    label: 'Denver airline and gate directory',
    url: 'https://www.flydenver.com/airlines/',
  },
  iah: {
    heading: 'Checking in at Houston',
    text: 'The Terminal B ticketing lobby and North Concourse are open. If your flight leaves from B, you can check in there again. The temporary detour to Terminal C has ended.',
    label: 'Houston airport alerts',
    url: 'https://www.fly2houston.com/iah/alerts/',
  },
  ewr: {
    heading: 'Connecting between A and C at Newark',
    text: 'After a domestic United arrival, use the free United shuttle between gates A28 and C71 to stay inside security. The Terminal B stop is drop-off only. AirTrain runs outside security and its Terminal A stop requires a walk or a shuttle.',
    label: 'Newark shuttle hours and directions',
    url: 'https://www.newarkairport.com/flights/connections-guide',
  },
  sfo: {
    heading: 'Where to check in at SFO',
    text: 'During Terminal 3 construction, United directs passengers with D or E gates to Terminal 2 check-in and those with F gates to Terminal 3. The combined Terminals 2 and 3 AirTrain station serves both buildings.',
    label: 'SFO construction and check-in guide',
    url: 'https://www.flysfo.com/flight-info/alerts-advisories/terminal-3-construction-closures-passenger-impacts',
  },
  iad: {
    heading: 'Finding your gate at Dulles',
    text: 'Concourse E is open with 14 United gates for domestic and international flights. Take the AeroTrain directly to E. For D gates, follow the mobile lounge signs in the main terminal.',
    label: 'Dulles Concourse E guide',
    url: 'https://www.flydulles.com/holidays2026',
  },
  lax: {
    heading: 'Getting to Metro from LAX',
    text: 'For Metro’s C and K lines, take the free Metro Connector bus to the LAX/Metro Transit Center. Look for the pink LAX Shuttle signs on the lower arrivals level. SkyLink has no confirmed passenger opening date.',
    label: 'LAX ground transportation guide',
    url: 'https://www.flylax.com/lax-traffic-and-ground-transportation',
  },
  nrt: {
    heading: 'Checking in at Narita',
    text: 'United check-in is on the fourth floor of Terminal 1, South Wing. Look for NRT on your ticket. HND means Haneda, a separate airport across Tokyo.',
    label: 'Narita’s United check-in map',
    url: 'https://www.narita-airport.jp/en/flight/airline-search/ual/',
  },
  gum: {
    heading: 'Island Hopper check-in',
    text: 'United closes check-in for Island Hopper flights 90 minutes before scheduled departure. Arrive early enough to finish checking in by that deadline. Check your itinerary for the stops on your travel date.',
    label: 'United’s Guam travel updates',
    url: 'https://guam.united.com/',
  },
};
