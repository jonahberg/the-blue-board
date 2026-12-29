// United mainline 787. Each entry is a published configuration, not inventory.
const source = 'https://knowmyseat.com/aircraft/ua-united--787-';
const aero = 'https://www.aerolopa.com/ua-78';
const pitch = { W:38, E:34, Y:31 };
const standard = [
  ['20 30', 'Plan on overhead storage for takeoff and landing.'],
  ['20A 20L 21A 21L 22A 22L', 'The wing fills part of the view.'],
];

export default {
  '787-8-dreamliner': [{
    name: '78H', source: source + '8', sources: [aero + 'h'],
    pitch, counts: { J: 28, W: 21, E: 36, Y: 158 },
    rows: [
      '1-7 A/DF/L J', '20-22 AC/DEF/JL W',
      '30-31 ABC/DEF/JKL E', '32-33 ABC/DEF/JKL YEY', '34-39 ABC/DEF/JKL Y',
      '40 ABC/-/JKL Y', '42 ABC/DEF/JKL E', '43 ABC/DEF/JKL YYE',
      '44-51 ABC/DEF/JKL Y', '52 AC/DEF/- Y', '53 -/DEF/- Y',
    ],
    exit: '42A 42B 42C 42J 42K 42L',
    offset: '2A 2L 4A 4L 5A 5L 7A 7L 40A 40L 42A 42L 50A 50L',
    limited: '39D 39E 39F 40 51J 51K 51L 52A 52C 53',
    notes: standard,
  }],
  '787-9-dreamliner': [{
    name: 'Elevated', source: source + '9-v-2',
    sources: [aero + 'l', 'https://www.nerdwallet.com/travel/learn/united-polaris'],
    pitch, counts: { S: 8, J: 56, W: 35, E: 39, Y: 84 },
    rows: [
      '1 A/DF/L S', '2-8 A/DF/L J', '9 A/DF/L S', '10-12 A/DF/L J',
      '14-17 A/DF/L J', '20-24 AC/DEF/JL W', '30-31 ABC/-/JKL E',
      '32-34 ABC/DEF/JKL E', '35-43 ABC/DEF/JKL Y', '44 -/DEF/- Y',
    ],
    exit: '30', offset: '5A 5L 24A 24L 30A 30L 41A 41L',
    limited: '43A 43B 43C 43J 43K 43L 44',
    notes: [
      ...standard,
      ['1A 1L 9', 'Larger Studio suite with a sliding door and a guest ottoman.'],
      ['1D 1F', 'These center Studios have doors but lack the guest ottoman.'],
      ['9', 'Near the galley and lavatory.'],
      ['32D 32E 32F', 'First center row behind Premium Plus. Plan on overhead storage.'],
    ],
    doors: true,
  }, {
    name: 'Standard', doors: false, source: source + '9-v-1', sources: [aero + 'p'],
    pitch, counts: { J: 48, W: 21, E: 39, Y: 149 },
    rows: [
      '1-12 A/DF/L J', '20-22 AC/DEF/JL W', '30 ABC/DEF/JKL E',
      '31-33 ABC/DEF/JKL EYE', '34 ABC/DEF/JKL EYY', '35 ABC/DEF/JKL Y',
      '42 ABC/-/JKL E', '43 ABC/-/JKL Y', '44 ABC/DEF/JKL YEY',
      '45-55 ABC/DEF/JKL Y', '56-57 BC/DEF/JK Y',
    ],
    exit: '42', limited: '35 57',
    offset: '2A 2L 4A 4L 5A 5L 6A 6L 8A 8L 10A 10L 12A 12L 42A 42L 53A 53L 54A 54L',
    notes: [
      ...standard,
      ['30A 30L 31A 31L 32A 32L 33A 33L 34A 34L 35A 35L', 'The wing fills part of the view.'],
      ['34 35', 'Close to a lavatory.'],
      ['44D 44E 44F', 'Near the galley. Plan on overhead storage.'],
    ],
  }],
  '787-10-dreamliner': [{
    name: '78J', source: source + '10',
    sources: [aero + 'j', 'https://seatinside.com/airlines/ua/787-ua-78j'],
    pitch, counts: { J: 44, W: 21, E: 54, Y: 199 },
    rows: [
      '1-11 A/DF/L J', '20-22 AC/DEF/JL W', '30-34 ABC/DEF/JKL E',
      '35-39 ABC/DEF/JKL Y', '40 ABC/-/JKL Y', '42 ABC/-/JKL E',
      '43 ABC/-/JKL Y', '44 ABC/DEF/JKL YEY', '45-58 ABC/DEF/JKL Y',
      '59 BC/DEF/JK Y', '60 -/DEF/- Y',
    ],
    exit: '42', noWindow: '42A 53A 53L',
    offset: '2A 2L 4A 4L 5A 5L 6A 6L 8A 8L 10A 10L 54A 54L',
    limited: '39D 39E 39F 40 59B 59C 59J 59K 60',
    notes: [...standard, ['44D 44E 44F', 'These seats face the galley.']],
  }],
};
