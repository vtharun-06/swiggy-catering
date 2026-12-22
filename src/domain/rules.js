// Booking rules: headcount changes, cancellation slabs, price lock, timings.
const H = 3600 * 1000;

export const HEADCOUNT_FLEX = 0.10; // ±10%
export const CHANGE_CUTOFF_HOURS = 48;
export const PRICE_LOCK_DAYS = 14;
export const WAVES = 3;
export const WAVE_GAP_MIN = 15;
export const READY_BEFORE_MIN = 60; // food ready at most 60 min before first serving
export const CONSUME_WITHIN_HOURS = 4;

export const CANCELLATION_SLABS = [
  { minHours: 168, charge: 0, label: "More than 7 days before: free" },
  { minHours: 48, charge: 0.25, label: "2 to 7 days before: 25%" },
  { minHours: 24, charge: 0.5, label: "24 to 48 hours before: 50%" },
  { minHours: -Infinity, charge: 1, label: "Under 24 hours: 100%" },
];

export function hoursUntil(eventTime, now = new Date()) {
  return (new Date(eventTime).getTime() - now.getTime()) / H;
}

export function cancellationCharge(eventTime, amount, now = new Date()) {
  const h = hoursUntil(eventTime, now);
  const slab = CANCELLATION_SLABS.find((s) => h >= s.minHours);
  return { rate: slab.charge, charge: Math.round(amount * slab.charge), label: slab.label, hoursLeft: h };
}

// lockedCount is the headcount at lock; changes are measured against it.
export function checkHeadcountChange(lockedCount, newCount, eventTime, now = new Date()) {
  const n = Number(newCount);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, reason: "Enter a whole number of people." };
  const h = hoursUntil(eventTime, now);
  if (h < CHANGE_CUTOFF_HOURS) {
    return { ok: false, needsTopUp: n > lockedCount, reason: `Headcount is frozen ${CHANGE_CUTOFF_HOURS} hours before the event. Use a same-day top-up for extra people.` };
  }
  const min = Math.ceil(lockedCount * (1 - HEADCOUNT_FLEX));
  const max = Math.floor(lockedCount * (1 + HEADCOUNT_FLEX));
  if (n < min || n > max) {
    return { ok: false, needsRestaurantApproval: true, min, max, reason: `Changes within ±10% (${min} to ${max}) go through automatically. Bigger changes need the restaurant's approval.` };
  }
  return { ok: true, min, max };
}

export function priceLockInfo(eventTime, now = new Date()) {
  const days = hoursUntil(eventTime, now) / 24;
  return days <= PRICE_LOCK_DAYS
    ? { locked: true, text: "Price locked: the event is within 14 days." }
    : { locked: false, text: "Event is more than 14 days away: the restaurant's ingredient-price clause applies (shown before payment)." };
}

export function deliveryPlan(eventTime, headcount, maxPerSlot = Infinity) {
  const serve = new Date(eventTime).getTime();
  const waves = [];
  let remaining = headcount;
  for (let i = 0; i < WAVES; i++) {
    const meals = i === WAVES - 1 ? remaining : Math.round(headcount / WAVES);
    remaining -= meals;
    const arrive = new Date(serve - (WAVES - 1 - i) * WAVE_GAP_MIN * 60000 - 10 * 60000);
    waves.push({ wave: i + 1, meals, arriveBy: arrive.toISOString(), riders: Math.ceil(meals / 40) });
  }
  const readyBy = new Date(serve - READY_BEFORE_MIN * 60000);
  const eatBy = new Date(readyBy.getTime() + CONSUME_WITHIN_HOURS * H);
  return { waves, readyBy: readyBy.toISOString(), eatBy: eatBy.toISOString(), splitNeeded: headcount > maxPerSlot };
}
