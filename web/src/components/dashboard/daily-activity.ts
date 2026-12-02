// Registered / printed counts per hour or day (India time) for the dashboard.
export type DayCount = { day: string; registered: number; printed: number };

/**
 * Hourly rows ("YYYY-MM-DDTHH", India time) laid out over a date range: one slot per hour when `hourly`, else the
 * hours are added up per day. Empty slots are filled with zero so the axis is continuous; no slot after `now`.
 */
export function fillSlots(rows: DayCount[], from: string, to: string, hourly: boolean, now: string): DayCount[] {
  const sums = new Map<string, DayCount>();
  for (const row of rows) {
    const key = hourly ? row.day : row.day.slice(0, 10);
    const slot = sums.get(key) ?? { day: key, registered: 0, printed: 0 };
    slot.registered += row.registered;
    slot.printed += row.printed;
    sums.set(key, slot);
  }
  const out: DayCount[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.toISOString().slice(0, 10);
    for (let h = 0; h < (hourly ? 24 : 1); h++) {
      const key = hourly ? `${day}T${String(h).padStart(2, '0')}` : day;
      if (key > now.slice(0, key.length)) break;
      out.push(sums.get(key) ?? { day: key, registered: 0, printed: 0 });
    }
  }
  return out;
}
