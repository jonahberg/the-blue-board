// Shared by /flight and its text/markdown representation. This module reaches the middleware,
// so it stays independent of the fleet and hub guides (and their bare JSON imports).
import { HISTORY_WINDOW_DAYS, TYPICAL_LATE_MIN_DAYS } from './flight-page.js';
import { ON_TIME_GRACE_MIN } from './hub-health.js';

export const FLIGHT_EXAMPLES = ['UA1', 'UA929', 'UA5103'];

export const FLIGHT_GUIDE = [
  {
    question: 'Which flight is mine?',
    answer: 'United can use the same number for several flights in a day. Match both airports and the departure date on your ticket. If another leg is showing, choose yours under “Other flights” before you share it.',
  },
  {
    question: 'Is my plane running late?',
    answer: 'When United assigns a plane, check its previous flight. A late inbound can leave less time at the gate to get ready for your departure. Check again if the aircraft changes.',
  },
  {
    question: 'Will I make my United connection?',
    answer: 'In My Flights, enter both flight numbers and select Check. Verify the airports and dates, then choose Watch both flights. Compare the time between flights with the estimated walk and check your boarding deadline with United.',
  },
  {
    question: 'What if my connection looks too tight?',
    answer: 'Compare later nonstops or a one-stop route through another U.S. hub. Cached schedules can be incomplete. You can copy a message for a United agent to check seats and changes. The Blue Board can’t rebook you.',
  },
  {
    question: 'What counts as on time?',
    answer: `For this route and flight number, we count recorded departures up to ${ON_TIME_GRACE_MIN} minutes after schedule as on time. The last ${HISTORY_WINDOW_DAYS} days exclude today. Cancellations, diversions and missing times stay out of the rate.`,
  },
  {
    question: 'How late is this flight when it runs late?',
    answer: `After at least ${TYPICAL_LATE_MIN_DAYS} departures more than ${ON_TIME_GRACE_MIN} minutes late, we show the median delay on those days, rounded to five minutes. A departure delay can shrink in the air. For a connection, check the expected arrival time.`,
  },
  {
    question: 'Which seats and Wi-Fi will my plane have?',
    answer: 'When we can match the aircraft, you can see its cabin layout, seat counts and Wi-Fi. United can switch planes. Check the aircraft registration again before boarding and confirm your seat with United.',
  },
  {
    question: 'Why is a flight missing?',
    answer: 'We use schedules from nine airport boards. A late update or a route outside our coverage can leave a gap. A missing flight doesn’t mean United canceled it. Check with United before changing plans.',
  },
];
