// Turns a one-line event brief into structured fields without any AI.
// "Fest dinner, 15 Jan 8 pm, 450 people, 70% veg, 20 Jain, ₹180 per head, Hall A"
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

export function parseBrief(text, now = new Date()) {
  const t = String(text || "");
  const lower = t.toLowerCase();
  const num = (re) => { const m = lower.match(re); return m ? Number(m[1].replace(/,/g, "")) : null; };

  const headcount = num(/(\d[\d,]*)\s*(?:people|persons|pax|heads|guests|students|plates)/);
  const vegPct = num(/(\d{1,3})\s*%\s*veg/);
  const jain = num(/(\d+)\s*jain/) ?? 0;
  const vegan = num(/(\d+)\s*vegan/) ?? 0;
  const budget = num(/(?:₹|rs\.?|inr)\s*(\d[\d,]*)\s*(?:\/|per)?\s*(?:head|plate|person)?/) ?? num(/(\d[\d,]*)\s*(?:per head|\/head|per plate)/);

  // date: "15 Jan" or "Jan 15", time: "8 pm" / "20:00"
  let date = null;
  let m = lower.match(/(\d{1,2})\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/) ;
  let day, mon;
  if (m) { day = +m[1]; mon = MONTHS[m[2]]; }
  else if ((m = lower.match(/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*(\d{1,2})/))) { day = +m[2]; mon = MONTHS[m[1]]; }
  let hour = 13, minute = 0;
  const tm = lower.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/) || lower.match(/\b(\d{1,2}):(\d{2})\b/);
  if (tm) {
    hour = +tm[1]; minute = tm[2] ? +tm[2] : 0;
    if (tm[3] === "pm" && hour < 12) hour += 12;
    if (tm[3] === "am" && hour === 12) hour = 0;
  } else if (/dinner/.test(lower)) hour = 20;
  if (mon !== undefined) {
    let year = now.getFullYear();
    const candidate = new Date(year, mon, day, hour, minute);
    if (candidate < now) year += 1;
    date = new Date(year, mon, day, hour, minute);
  }

  const meal = /breakfast/.test(lower) ? "breakfast" : /snack|tea/.test(lower) ? "snacks" : /dinner/.test(lower) ? "dinner" : "lunch";
  const parts = t.split(",").map((s) => s.trim()).filter(Boolean);
  const venue = parts.find((p) => /hall|auditorium|block|ground|lawn|court|room|centre|center|amphi/i.test(p)) || null;
  const name = parts[0] && !/\d/.test(parts[0]) ? parts[0] : "Event";

  const vegShare = vegPct != null ? Math.min(100, Math.max(0, vegPct)) / 100 : 0.5;
  const veg = headcount ? Math.max(Math.round(headcount * vegShare), jain + vegan) : null;

  const missing = [];
  if (!headcount) missing.push("headcount");
  if (!date) missing.push("date");
  if (!budget) missing.push("budget per head");

  return {
    name, meal, headcount, vegCount: veg, nonVegCount: headcount ? headcount - veg : null,
    jainCount: jain, veganCount: vegan, budgetPerHead: budget,
    eventTime: date ? date.toISOString() : null, venue, missing, parsedBy: "rules",
  };
}

// Builds the brief from the event form. Returns { brief, errors } where errors maps field id -> message.
export const SPECIAL_REQUESTS_MAX = 500;
export const CAMPUS_RULES_MAX = 300;
export function briefFromForm(f = {}, now = new Date()) {
  const errors = {};
  const int = (v) => (v === "" || v == null ? null : Number(v));
  const name = String(f.name || "").trim();
  const meal = String(f.meal || "");
  const venue = String(f.venue || "").trim();
  const special = String(f.specialRequests || "").trim();
  const campusRules = String(f.campusRules || "").trim();
  const headcount = int(f.headcount), vegCount = int(f.vegCount), budget = int(f.budgetPerHead);
  const jain = int(f.jainCount) ?? 0, vegan = int(f.veganCount) ?? 0;
  const when = f.eventTime ? new Date(f.eventTime) : null;

  if (!name) errors.name = "Enter the event name.";
  else if (name.length > 80) errors.name = "Keep the event name under 80 characters.";
  if (!["breakfast", "lunch", "snacks", "dinner"].includes(meal)) errors.meal = "Pick the meal.";
  if (!when || isNaN(when)) errors.eventTime = "Enter the date and serving time.";
  else if (when <= now) errors.eventTime = "The event date and time must be in the future.";
  if (!Number.isInteger(headcount) || headcount < 20 || headcount > 2000) errors.headcount = "Headcount must be a whole number from 20 to 2,000.";
  if (!Number.isInteger(vegCount) || vegCount < 0) errors.vegCount = "Enter how many people eat veg (0 or more).";
  else if (Number.isInteger(headcount) && vegCount > headcount) errors.vegCount = "Veg count can't be more than the headcount.";
  if (!Number.isInteger(jain) || jain < 0) errors.jainCount = "Jain count must be 0 or more.";
  if (!Number.isInteger(vegan) || vegan < 0) errors.veganCount = "Vegan count must be 0 or more.";
  if (!errors.vegCount && !errors.jainCount && !errors.veganCount && jain + vegan > vegCount) errors.jainCount = "Jain and vegan people are part of the veg count, so together they can't be more than it.";
  if (!Number.isInteger(budget) || budget < 50 || budget > 2000) errors.budgetPerHead = "Budget must be a whole number of rupees from ₹50 to ₹2,000 per head.";
  if (!venue) errors.venue = "Enter the venue, e.g. Main Auditorium.";
  if (special.length > SPECIAL_REQUESTS_MAX) errors.specialRequests = `Keep special requests under ${SPECIAL_REQUESTS_MAX} characters.`;
  if (campusRules.length > CAMPUS_RULES_MAX) errors.campusRules = `Keep campus rules under ${CAMPUS_RULES_MAX} characters.`;

  if (Object.keys(errors).length) return { brief: null, errors };
  return {
    errors: null,
    brief: {
      name, meal, headcount, vegCount, nonVegCount: headcount - vegCount, jainCount: jain, veganCount: vegan,
      budgetPerHead: budget, eventTime: when.toISOString(), venue, specialRequests: special, campusRules, missing: [], parsedBy: "form",
    },
  };
}
