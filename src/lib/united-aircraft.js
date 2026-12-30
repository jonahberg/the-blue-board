// The number alongside "Aircraft" on United flight status is the fleet
// number, not the flight number. Never publish a reader's entry as an assignment.
export function findUnitedAircraft(fleet, entry, types) {
  const number = String(entry).trim().replace(/^#\s*/, '');
  if (!/^\d{3,4}$/.test(number) || !Array.isArray(fleet)) return null;
  const matches = fleet.filter(row => row && String(row.a) === number);
  if (matches.length !== 1) return null;
  const row = matches[0];
  if (!/^N[A-Z0-9]{2,5}$/.test(row.r) || !types.includes(row.t)) return null;
  return row;
}
