// Keep the hub and fleet modules (and their Vite JSON imports) out of the Node sitemap function.
import { hubOrder } from '../hubs/index.js';
import { fleetOrder } from '../fleet/index.js';

const knownHubs = new Set(hubOrder);
const knownFleet = new Set(fleetOrder);

/**
 * Resolves a tag to a { label, url } object, or null if unknown.
 * Hub tags → /hubs/{tag}, fleet tags → /fleet/{tag}.
 */
export function resolveTag(tag) {
  if (knownHubs.has(tag)) {
    return { label: tag.toUpperCase() + ' Hub', url: `/hubs/${tag}` };
  }
  if (knownFleet.has(tag)) {
    // Format fleet label from the slug, keeping the variant hyphen:
    //   "737-max-8" → "Boeing 737 MAX 8", "787-9-dreamliner" → "Boeing 787-9 Dreamliner",
    //   "767-300er" → "Boeing 767-300ER", "a321neo" → "A321neo".
    // (A blanket hyphen→space rendered "Boeing 787 9 Dreamliner" on live pages, and `\ber\b`
    // never matched the "er" glued to "300".)
    const label = tag
      .replace(/-dreamliner$/, ' Dreamliner')
      .replace(/^a(\d)/, 'A$1')
      .replace(/^(\d{3})-max-(\d+)$/, '$1 MAX $2')
      .replace(/(\d)er\b/, '$1ER')
      .replace(/^(\d)/, 'Boeing $1');
    return { label, url: `/fleet/${tag}` };
  }
  console.warn(`News: unknown tag "${tag}" — no cross-link generated`);
  return null;
}
