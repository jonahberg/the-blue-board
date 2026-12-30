// North-up fleet markers. Each drawing is 100 units long with its centreline at x=0.
// Wing chords, engines and tails are optically thickened for 11–18 px. Mirror the
// same side across the body so no heading moves the centre of the silhouette.
const regional = 'M0 0C3 0 6.2 7 6.2 14V69C6.2 81 3.5 89 1.5 96Q0 101 -1.5 96C-3.5 89 -6.2 81 -6.2 69V14C-6.2 7 -3 0 0 0Z';
const narrow = 'M0 0C3 0 6.7 5.8 6.7 13V75C6.7 82 3.5 90 1.65 98Q0 101 -1.65 98C-3.5 90 -6.7 82 -6.7 75V13C-6.7 5.8 -3 0 0 0Z';
const wide = 'M0 0C3.8 0 7.4 5.5 7.4 12V73C7.4 81 4.3 89 1.8 98Q0 101 -1.8 98C-4.3 89 -7.4 81 -7.4 73V12C-7.4 5.5 -3.8 0 0 0Z';

const jets = {
  rearJet: {
    body: regional,
    wing: 'M2 40L34.7 55L37.5 54.6L37.5 59.7L35.3 61.2L15 57.9L5 57.9L2 56Z',
    engine: 'M4 71L8.5 70L8.6 66Q8.9 65 10 65H13.5Q15 65 15 67V76L13.5 80H9.5L8.5 76.5L4 75.2Z',
    tail: 'M0 83.5L14.9 95.2V100L0 96.5Z',
  },
  eJet: {
    body: regional,
    wing: 'M3 38L39 53L42 52V59L17 56H3Z',
    engine: 'M12 46V36Q12 35 14 35H18Q20 35 20 37V48Z',
    tail: 'M0 81L16 91V96L0 93Z',
  },
  b737: {
    body: narrow,
    wing: 'M3 34.5L41.9 54.5L45 54.1L45.5 60.4L43.6 61.1L20.8 55.7L9 55.2L3 56Z',
    engine: 'M12.8 44.5L13 35.3Q13.2 33.6 14.6 33.6H19.3Q20.6 33.6 20.8 35.4L21 45.8L19.2 49L13.9 48Z',
    tail: 'M0 80L17.6 91.2L17.6 96.4L0 93.5Z',
  },
  a320: {
    body: 'M0 0C4.6 0 7 6 7 12V76Q7 86 1.5 98Q0 101 -1.5 98Q-7 86 -7 76V12C-7 6 -4.6 0 0 0Z',
    wing: 'M3 35L43 56L45 55V62L43 61L16 55H3Z',
    engine: 'M13 46V34Q13 32 15 32H20Q22 32 22 34V48Z',
    tail: 'M0 80L16 92V97L0 93Z',
  },
  b757: {
    body: regional,
    wing: 'M3 36L36 54L39 54V60L16 55H3Z',
    engine: 'M11 44V35Q11 33 13 33H17Q19 33 19 35V48Z',
    tail: 'M0 81L15 91V96L0 93Z',
  },
  b767: {
    body: narrow,
    wing: 'M3 33L42 57L43 63L18 55H3Z',
    engine: 'M11 43V35Q11 33 13 33H18Q20 33 20 35V48Z',
    tail: 'M0 79L16 91V97L0 93Z',
  },
  b777: {
    body: wide,
    wing: 'M3 32L39 56L46 63V66L19 56L3 57Z',
    engine: 'M10.5 46V33Q10.5 31 13 31H20Q22 31 22 33V49Z',
    tail: 'M0 78L17 92V97L0 92Z',
  },
  b787: {
    body: wide,
    wing: 'M3 33.5L34 54.4Q45.3 62.5 48.2 68.6L47.3 69.4L20.4 57.5L9 56.9L3 58.4Z',
    engine: 'M11.6 35.5Q11.7 33.2 13.3 33.2H20.1Q21.7 33.2 21.9 35.5L21.8 46L19.5 49.3H13.1L11.7 46Z',
    tail: 'M0 80.5Q16.2 91.2 18 97L17 97.3L0 92.6Z',
  },
};

/** Only local drawing names can reach the SVG or cache, never raw feed values. */
export function planeFamily(acType, express) {
  const code = typeof acType === 'string' ? acType.trim().toUpperCase() : '';
  if (/^(CRJ[279X]?|E13[05]|E145|E45X|ERJ145)$/.test(code)) return 'rearJet';
  if (/^(E1[79]\d|E75[LS]?|E70)$/.test(code)) return 'eJet';
  if (/^A(31[89]|32[01]|2[01]N|19N)$/.test(code)) return 'a320';
  if (/^B(73[789]|3[89]M)$/.test(code)) return 'b737';
  if (/^B75[23]$/.test(code)) return 'b757';
  if (/^B76[234]$/.test(code)) return 'b767';
  if (/^B77[23LEW89]$/.test(code)) return 'b777';
  if (/^B78[89X]$/.test(code)) return 'b787';
  return express ? 'eJet' : 'b737';
}

// Reuse one decoded image across all headings and sizes of a family and fill.
const images = new Map();
export function planeImage(family, fill) {
  const id = family + fill;
  const cached = images.get(id);
  if (cached) return cached;
  const { body, wing, engine, tail } = jets[family];
  const side = '<path d="' + wing + engine + tail + '"/>';
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-50 0 100 100" fill="' + fill + '">' +
    side + '<g transform="scale(-1 1)">' + side + '</g><path d="' + body + '"/></svg>';
  const src = 'data:image/svg+xml,' + encodeURIComponent(svg);
  images.set(id, src);
  return src;
}
