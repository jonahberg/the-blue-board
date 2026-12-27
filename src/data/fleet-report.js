// October 20 investor update, p. 21. Every number is a family total. No tail
// is created, retired or reclassified on the strength of a forecast.
export const fleetSources = {
  coastliner: 'https://united.mediaroom.com/2026-12-17-Uniteds-New-and-Exclusive-Transcontinental-Aircraft-Takes-Off-January-7-Tickets-for-Coastliner-On-Sale-Today',
  crj: 'https://united.mediaroom.com/2026-12-16-Uniteds-Most-Premium-Regional-Jet-Takes-Flight-This-Month',
  tsa: 'https://united.mediaroom.com/2026-12-03-United-Becomes-First-U-S-Airline-to-Launch-TSAs-One-Stop-Security-on-Transpacific-Flights',
  starlink: 'https://united.mediaroom.com/2026-11-12-More-Than-Half-of-Uniteds-Daily-Flights-Now-Have-Starlink%2C-in-Time-for-Thanksgiving-Travel',
  plan: 'https://ir.united.com/static-files/75da4193-0a15-4071-9f12-b96bd60a5fea#page=21',
  seatMaps: 'https://www.united.com/en/us/fly/company/aircraft.html',
  xlr: 'https://www.aerotime.aero/articles/united-airlines-a321xlr-debuts-internationally-with-flights-to-amsterdam-dublin',
};

export const fleetFamilies = [
  { name: '777-200 and -300', reported: 96, projected: 96, types: ['777-200', '777-200er', '777-300er'] },
  { name: '787', reported: 95, projected: 99, types: ['787-8-dreamliner', '787-9-dreamliner', '787-10-dreamliner'] },
  { name: '767', reported: 53, projected: 53, types: ['767-300er', '767-400er'] },
  { name: '757', reported: 61, projected: 61, types: ['757-200', '757-300'] },
  { name: '737 MAX', reported: 304, projected: 320, types: ['737-max-8', '737-max-9'] },
  { name: '737-700, -800 and -900', reported: 329, projected: 329, types: ['737-700', '737-800', '737-900', '737-900er'] },
  { name: 'A319 and A320', reported: 129, projected: 122, types: ['a319', 'a320'] },
  { name: 'A321neo and XLR', reported: 76, projected: 86, types: ['a321neo'] },
];
