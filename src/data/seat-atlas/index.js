import airbus from './airbus.js';
import boeing from './boeing.js';
import wide from './wide.js';
import dreamliners from './dreamliners.js';

// Only the current aircraft travels with the page. Load the full list on request for Swap check.
export const seatPlans = { ...airbus, ...boeing, ...wide, ...dreamliners };
export const checkedOn = '2026-12-29';
