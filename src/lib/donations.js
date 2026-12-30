import { SUPPORT_AMOUNTS, supportAmountUrl, supportUrl } from './support-link.js';
import { personalCountLine } from './usage-count.js';

export const SUGGESTED_DONATION_USD = 17;
export const MONTHLY_COST_USD = 500;
const COST = `$${SUGGESTED_DONATION_USD}`;
export const ASK_LINE = 'Your support pays for live flight data and keeps The Blue Board free.';
export const SUGGESTED_DONATION_LABEL = `Donate ${COST}`;
export const DONATE_LABEL = 'Donate';
export const SUPPORT_SHEET_TITLE = DONATE_LABEL;
export const DONATE_MONTHLY_LABEL = `${DONATE_LABEL} every month`;
export const OTHER_AMOUNT_LABEL = 'Other amount';
export const ABOUT_INTRO_LINE = `${ASK_LINE} It costs about $${MONTHLY_COST_USD} a month to run.`;
const COST_BREAKDOWN = `Live flight data, schedules, servers and AI delay explanations cost about $${MONTHLY_COST_USD} a month.`;
export const ABOUT_PAGE_LINE = `${ASK_LINE} ${COST_BREAKDOWN}`;
export const LANDED_TOAST_LINE = `Glad you landed ✈️ ${ASK_LINE}`;
export const WALL_CAPTION_LINE = 'Thank you to the readers who helped get The Blue Board off the ground.';
export const THANKS_COST_LINE = `Thanks for keeping The Blue Board free and ad-free. ${COST_BREAKDOWN} Your donation helps me pay those bills.`;

export function donationLabel({ links } = {}) {
  return supportAmountUrl(SUGGESTED_DONATION_USD, 'day', { links }) ? SUGGESTED_DONATION_LABEL : DONATE_LABEL;
}

export function donationHref(placement, { links } = {}) {
  return supportAmountUrl(SUGGESTED_DONATION_USD, placement, { links }) ?? supportUrl(placement);
}

export function amountLabel(amount) {
  return `$${amount}`;
}

/**
 * The amount ladder for one surface: one button per amount that has a fixed link, smallest first,
 * each with its own placement label (`fleet-end-17`), then "Other amount" on the any-amount link.
 * null when no amount has a link: the surface then shows its single "Donate" instead.
 *
 * The suggested amount ($17, SUGGESTED_DONATION_USD) is `primary`: where the ladder is a surface's only
 * row of buttons (the content-page card, the sheet and panel) it is the filled one. `without`
 * leaves amounts out: About drops the $17, which its "Donate $17" button above already is.
 *
 * @param {string} placement the surface's `data-support` label, e.g. "fleet-end" or "about"
 * @param {{other?: string, without?: number[], links?: Record<number, string|null>}} [opts] `other`
 *   is the "Other amount" link's label (default `<placement>-other`); `links` is a test seam
 * @returns {{amounts: Array<{amount: number, text: string, placement: string, href: string, primary: boolean}>,
 *   other: {text: string, placement: string, href: string}}|null}
 */
export function supportLadder(placement, { other = `${placement}-other`, without = [], links } = {}) {
  const amounts = [];
  for (const amount of SUPPORT_AMOUNTS) {
    if (without.includes(amount)) continue;
    const label = `${placement}-${amount}`;
    const href = supportAmountUrl(amount, label, { links });
    if (href) amounts.push({ amount, text: amountLabel(amount), placement: label, href, primary: amount === SUGGESTED_DONATION_USD });
  }
  if (!amounts.length) return null;
  return { amounts, other: { text: OTHER_AMOUNT_LABEL, placement: other, href: supportUrl(other) } };
}


export function aboutLadder({ links } = {}) {
  return supportLadder('about', { without: [SUGGESTED_DONATION_USD], links });
}


export function supportSheetCopy(placement, { links } = {}) {
  const ladder = supportLadder(placement, { links });
  const other = `${placement}-other`;
  return {
    core: ASK_LINE,
    ladder,
    help: ladder ? null : { text: DONATE_LABEL, placement: other, href: supportUrl(other) },
  };
}

export function supportStripCopy({ flightsThisMonth = 0 } = {}) {
  return { lead: personalCountLine(flightsThisMonth), text: ASK_LINE, button: donationLabel() };
}

/**
 * The flight page's support line: the sentence, then its link, "Donate $17" to the fixed $17 link.
 * The same in every state, so the page's own markup is the whole line and nothing changes after load.
 * @returns {{text: string, link: string}}
 */
export function flightPageSupportCopy() {
  return { text: ASK_LINE, link: donationLabel() };
}

/**
 * The content pages' card after the content (SupportNote card): its heading, the page's one sentence
 * on how its facts are checked where it has one, then the sentence. Without an amount ladder its one
 * button says `button` ("Donate"); with one, the ladder takes the button's place.
 *
 * @param {{checkedAgainst?: string}} [opts] `checkedAgainst` is the page's one sentence on how its
 *   facts are checked
 */
export function supportCardCopy({ checkedAgainst = '' } = {}) {
  const checked = typeof checkedAgainst === 'string' ? checkedAgainst.trim() : '';
  return {
    heading: 'Did this page help?',
    intro: [checked, ASK_LINE].filter(Boolean).join(' '),
    button: DONATE_LABEL,
  };
}
