// Cross-checked by seat number, including abbreviated rows and changes within
// a block. Domestic 777s with identical totals need the subfleet as well.
const singleCenter = [
  '1 A/F/L J', '2 A/D/L J', '3 A/F/L J', '4 A/D/L J',
  '5 A/F/L J', '6 A/D/L J', '7 A/F/L J', '8 A/D/L J',
  '9 A/F/L J', '10 A/D/L J',
];
const domesticFront = [
  '1-3 AB/DEFG/KL F', '4 AB/-/KL F',
  '16 -/DEFG/- E', '17-23 ABC/DEFG/JKL E', '24-26 ABC/DEFG/JKL EYE',
];
const domesticRearFacing = '1A 1B 1K 1L 2D 2E 2F 2G 3A 3B 3K 3L';
const stow = 'Plan to stow your bag overhead for takeoff and landing.';
const galley = 'Galley activity may be noticeable here.';
const lav = 'Expect more foot traffic near the lavatories.';
const wing = 'Part of the view is over the wing.';

export default {
  '767-300er': [
    {
      name: '76L · High-J',
      description: 'The 46-seat Polaris cabin extends to row 18. Premium Plus starts with two pairs in row 20.',
      source: 'https://knowmyseat.com/aircraft/ua-united--767-300er-v-2',
      sources: ['https://www.aerolopa.com/ua-76l', 'https://www.seatsfrog.com/seatmaps/ua/767-300er'],
      counts: { J: 46, W: 22, E: 43, Y: 56 },
      rows: [
        ...singleCenter, '11 A/F/L J', '12 A/D/L J', '15 A/F/L J', '16 A/D/L J', '17-18 A/-/L J',
        '20 AB/-/KL W', '21-23 AB/DF/KL W',
        '30 -/DEF/- E', '31-40 AB/DEF/KL EYE', '41 AB/DEF/KL Y', '42 -/DEF/KL Y', '43-44 AB/DEF/KL Y',
      ],
      offset: '2A 2L 4A 4L 6A 6L 7A 7L 8A 8L 10A 10L 11A 11L 12A 12L 16A 16L 17A 17L 18A 18L',
      exit: '20',
      limited: '44D 44E 44F 44K 44L',
      crew: '43A 43B 44A 44B',
      notes: [
        ['1', galley], ['18 43D 43E 43F 43K 43L 44', lav],
        ['20A 20L 21A 21L 22A 22L 23A 23L', wing],
        ['21D 21F', 'The center pair starts here, by the bassinet position.'],
        ['30 31A 31B 31K 31L', stow],
      ],
    },
    {
      name: '76Q · Standard',
      description: 'The published 203-seat plan includes four seats United may hold for crew rest on long flights.',
      source: 'https://knowmyseat.com/aircraft/ua-united--767-300er-v-1',
      sources: [
        'https://www.aerolopa.com/ua-76q',
        'https://www.seatrecon.com/airlines/united-airlines/seat-maps/united-airlines-boeing-767-300er-203-seats-seat-map/',
        'https://linesider.app/browse/classes/boeing-767-300er-76q',
      ],
      tails: ['N641UA', 'N642UA', 'N643UA', 'N644UA', 'N647UA', 'N648UA', 'N649UA', 'N651UA', 'N654UA', 'N655UA', 'N656UA', 'N659UA', 'N660UA'],
      counts: { J: 30, W: 24, E: 32, Y: 117 },
      rows: [
        ...singleCenter, '20-23 AB/DF/KL W',
        '30-32 AB/DEF/KL E', '33 AB/DEF/KL YEE', '34-35 AB/DEF/KL YEY', '36-50 AB/DEF/KL Y', '51 -/-/KL Y',
      ],
      offset: '2A 2L 4A 4L 6A 6L 7A 7L 8A 8L 10A 10L 20A 20L 21A 21L 30A 30L 31A 31L',
      exit: '30A 30B 30K 30L 31A 31B 31K 31L',
      limited: '50D 50E 50F 51',
      crew: '49A 49B 50A 50B',
      notes: [
        ['1', galley], ['49D 49E 49F 50 51', lav],
        ['20A 20L 21A 21L 22A 22L 23A 23L 30A 30L 31A 31L 32A 32L 33A 33L 34A 34L 35A 35L 36A 36L 37A 37L 38A 38L', wing],
        ['30 31A 31B 31K 31L', stow],
      ],
    },
  ],
  '767-400er': [
    {
      name: '76U · Polaris',
      description: 'Polaris has a single seat in each center block. Row 12 has just one seat, 12D.',
      source: 'https://knowmyseat.com/aircraft/ua-united--767-400er',
      sources: ['https://www.aerolopa.com/ua-76u', 'https://www.seatsfrog.com/seatmaps/ua/767-400er'],
      counts: { J: 34, W: 24, E: 48, Y: 125 },
      rows: [
        ...singleCenter, '11 A/F/L J', '12 -/D/- J', '20-23 AB/DF/KL W',
        '30 AB/DEF/KL E', '31 AB/DEF/KL YEY', '32-37 AB/DEF/KL Y',
        '38-40 AB/DEF/KL E', '41 AB/DEF/KL YEE', '42-45 AB/DEF/KL YEY', '46-53 AB/DEF/KL Y', '54 -/DEF/KL Y',
      ],
      offset: '2A 2L 4A 4L 6A 6L 8A 8L 10A 10L 11A 11L 20A 20L 21A 21L 38A 38L 43A 43L',
      exit: '38A 38B 38K 38L',
      limited: '37 54',
      crew: '52A 52B 53A 53B',
      notes: [
        ['1 12 20 54', galley], ['37 38', lav], ['20 38', stow],
        ['22A 22L 23A 23L 30A 30L 31A 31L 32A 32L 33A 33L 34A 34L 35A 35L 36A 36L 37A 37L', wing],
        ['38D 38E 38F', 'A bassinet position is nearby.'],
      ],
    },
  ],
  '777-200': [
    {
      name: '77M · Domestic',
      description: 'Look for three seats per side in row 39. Both domestic versions have 28 seats in First.',
      source: 'https://knowmyseat.com/aircraft/ua-united--777-200-v-1',
      sources: [
        'https://www.aerolopa.com/ua-77m',
        'https://www.seatsfrog.com/seatmaps/ua/777-200',
        'https://linesider.app/browse/classes/boeing-777-200-77m',
      ],
      tails: ['N769UA', 'N771UA', 'N773UA', 'N774UA', 'N775UA', 'N776UA', 'N777UA', 'N778UA', 'N780UA', 'N781UA'],
      counts: { F: 28, E: 102, Y: 234 },
      rows: [
        ...domesticFront, '27-36 ABC/DEFG/JKL Y', '37 AB/-/KL Y',
        '39 ABC/-/JKL E', '40 ABC/DEFG/JKL YEY', '41-47 ABC/DEFG/JKL Y',
        '48-51 AB/DEFG/KL Y', '52 AB/DEFG/- Y', '53 -/DEFG/- Y',
      ],
      rear: domesticRearFacing,
      offset: '4A 4L 17A 17L 29A 29L 39A 39L',
      exit: '17A 17B 17C 17J 17K 17L 39',
      limited: '36D 36E 36F 36G 37 51K 51L 52A 52B 53',
      notes: [
        ['1A 1B 1K 1L 4 16 52A 52B 53', galley],
        ['16 17A 17B 17C 17J 17K 17L 39 40D 40E 40F 40G', stow],
        ['40F 40G', 'A bassinet position is nearby.'],
      ],
    },
    {
      name: '77G · Domestic',
      description: 'Look for two seats per side in rows 39 and 40. Verify Economy Plus designations in rows 40–41 with United.',
      source: 'https://knowmyseat.com/aircraft/ua-united--777-200-v-2',
      sources: ['https://www.aerolopa.com/ua-77g', 'https://linesider.app/browse/classes/boeing-777-200-77g'],
      tails: ['N210UA', 'N211UA', 'N212UA', 'N213UA', 'N214UA', 'N215UA', 'N768UA', 'N772UA', 'N779UA'],
      counts: { F: 28, E: 102, Y: 234 },
      // The seat-by-seat listing reconciles all 102 Economy Plus seats.
      // AeroLOPA's summary alone accounts for only 100 and differs at 40–41.
      rows: [
        ...domesticFront, '27-37 ABC/DEFG/JKL Y',
        '39 AB/-/KL E', '40 AB/DEFG/KL YEY', '41 ABC/DEFG/JKL YYEYYYYEYY',
        '42-47 ABC/DEFG/JKL Y', '48-51 BC/DEFG/KL Y', '52-53 -/DEFG/- Y',
      ],
      rear: domesticRearFacing,
      offset: '4A 4L 17A 17L 22A 22L 29A 29L 37A 37L 39A 39L',
      exit: '17A 17B 17C 17J 17K 17L 39',
      limited: '37 51B 51C 51K 51L 53',
      notes: [
        ['1A 1B 1K 1L 4 16 53', galley],
        ['16 17A 17B 17C 17J 17K 17L 39 40D 40E 40F 40G 41C 41J', stow],
        ['40D 40E 40F 40G 41C 41D 41E 41F 41G 41J', 'Published maps disagree here. Confirm the cabin on your United booking.'],
      ],
    },
  ],
  '777-200er': [
    {
      name: '77E · Polaris',
      description: 'The international layout has a center pair in Polaris through row 12. Row 15 has just two window seats.',
      source: 'https://knowmyseat.com/aircraft/ua-united--777-200er-v-1',
      sources: ['https://www.aerolopa.com/ua-77e', 'https://www.seatsfrog.com/seatmaps/ua/777-200er'],
      counts: { J: 50, W: 24, E: 46, Y: 156 },
      rows: [
        '1-12 A/DG/L J', '15 A/-/L J', '20-22 AB/DEFG/KL W',
        '30 -/DEFG/- E', '31-32 ABC/DEFG/JKL E', '33-34 ABC/DEFG/JKL EYE',
        '35-37 ABC/DEFG/JKL Y', '38 AB/-/- Y', '40 ABC/-/JKL E', '41 ABC/DEFG/JKL YEY',
        '42-50 ABC/DEFG/JKL Y', '51-52 AB/DEFG/KL Y', '53 -/DEFG/- Y',
      ],
      offset: '7A 7L 12A 12L 40A 40L',
      exit: '40',
      limited: '37D 37E 37F 37G 37J 37K 38B 52A 52B 52K 52L 53',
      notes: [
        ['1 8 9 53', galley], ['37 38 40B 40C 40J 40K 52', lav],
        ['20 30 31A 31B 31C 31J 31K 31L 40 41D 41E 41F 41G', stow],
        ['20D 20E 20F 20G 30 41D 41E 41F 41G', 'A bassinet position is nearby.'],
        ['12A 12L 15A 15L 20A 20L 21A 21L 22A 22L 31A 31L 32A 32L 33A 33L 34A 34L 35A 35L 36A 36L 37A 37L 38A', wing],
      ],
    },
    {
      name: '77O · Domestic',
      description: 'Four full rows of First in a 2–4–2 arrangement. Economy Plus begins in row 16.',
      source: 'https://knowmyseat.com/aircraft/ua-united--777-200er-v-2',
      sources: ['https://www.aerolopa.com/ua-77o'],
      counts: { F: 32, E: 124, Y: 206 },
      rows: [
        '1-4 AB/DEFG/KL F', '16-17 -/DEFG/- E', '18-26 ABC/DEFG/JKL E', '27-36 ABC/DEFG/JKL Y',
        '37 AB/-/KL Y', '39 ABC/-/JKL E', '40-41 ABC/DEFG/JKL E', '42-48 ABC/DEFG/JKL Y',
        '49-51 BC/DEFG/KL Y', '52-53 -/DEFG/- Y',
      ],
      rear: '1 3',
      offset: '4A 4L 22A 22L 37A 37L 39A 39L',
      exit: '39',
      limited: '36D 36E 36F 36G 37 51B 51C 51K 51L 53',
      notes: [
        ['1 4 16 53', galley],
        ['16 18A 18B 18C 18J 18K 18L 39 40D 40E 40F 40G', stow],
        ['40F 40G', 'A bassinet position is nearby.'],
      ],
    },
  ],
  '777-300er': [
    {
      name: '77X · Polaris',
      description: 'Polaris spans two sections. Rows 7 and 8 have window seats only. Economy starts at row 30.',
      source: 'https://knowmyseat.com/aircraft/ua-united--777-300er',
      sources: ['https://www.aerolopa.com/ua-77x', 'https://www.seatsfrog.com/seatmaps/ua/777-300er'],
      counts: { J: 60, W: 24, E: 62, Y: 204 },
      rows: [
        '1-6 A/DG/L J', '7-8 A/-/L J', '9-12 A/DG/L J', '15-18 A/DG/L J',
        '20-22 AB/DEFG/KL W', '30-33 ABC/DEFG/JKL E', '34-35 ABC/DEFG/JKL EYE',
        '36-43 ABC/DEFG/JKL Y', '45 ABC/-/JKL E', '46 ABC/DEFG/JKL YEY', '47-55 ABC/DEFG/JKL Y',
        '56-57 AC/DEFG/JL Y', '58 -/DEFG/- Y',
      ],
      offset: '2A 2L 4A 4L 6A 6L 7A 7L 8A 8L 10A 10L 12A 12L 16A 16L 18A 18L 45A 45L',
      noWindow: '30A 30L',
      exit: '30A 30B 30C 30J 30K 30L 45',
      limited: '43 57A 57C 57J 57L 58',
      notes: [
        ['20 30 45 46D 46E 46F 46G', stow],
        ['20A 20L 21A 21L 22A 22L 31A 31L 32A 32L 33A 33L 34A 34L 35A 35L 36A 36L 37A 37L 38A 38L 39A 39L', wing],
        ['56A 56C 56J 56L 57A 57C 57J 57L', 'The fuselage narrows here, leaving just two seats on this side.'],
      ],
    },
  ],
};
