// Builds up to 3 comparable quotes from real restaurant menus.
import { PACKAGING_PER_HEAD, GST_FOOD_RATE, EVENT_FEE, round } from "./money.js";
import { hoursUntil, deliveryPlan } from "./rules.js";

export const DEFAULT_SETTINGS = {
  eventOrders: true, maxPerDay: 300, maxPerSlot: 200, minHeadcount: 50,
  noticeHours: 72, bigOrderNoticeHours: 168, bigOrderThreshold: 150,
  blockedDates: [], eventDiscount: 0.15, priceClauseKg: null,
  deliveryMode: "swiggy", packing: "boxed", optedIn: false,
};
const RIDER_COST_PER_TRIP = 60; // demo assumption for wave delivery cost

const MAIN = /biryani|meals|thali|fried rice|pulao|ghee rice|mandi|kabsa|combo|noodles|parotta|porotta|chapati|rice bowl|appam/i;
const SIDE = /curry|masala|fry|65|paneer|kurma|korma|dal|kadai|chilli|stew|roast/i;
const DESSERT = /payasam|kheer|halwa|gulab|jamun|ice cream|dessert|falooda|sweet|brownie|pudding|cake/i;

// Swiggy menus can nest categories; flatten to a list of items.
export function flattenMenu(menu) {
  const out = [];
  const walk = (cats) => (cats || []).forEach((c) => {
    if (c.subcategories) walk(c.subcategories);
    (c.items || []).forEach((it) => out.push({ ...it, category: c.title }));
  });
  walk(menu?.categories);
  return out.filter((i) => i.inStock !== false && Number(i.price) > 0).map((i) => ({ ...i, price: normalisePrice(i.price) }));
}

// Price units are not stated in the MCP docs. Treat large values as paise.
export function normalisePrice(p) {
  const n = Number(p);
  return n > 5000 ? n / 100 : n;
}

function pick(items, re, veg, maxPrice = Infinity) {
  const pool = items.filter((i) => re.test(i.name) && (veg ? i.isVeg === true : i.isVeg === false) && i.price <= maxPrice)
    .sort((a, b) => (b.isBestseller ? 1 : 0) - (a.isBestseller ? 1 : 0) || a.price - b.price);
  return pool[0] || null;
}

function plateFor(items, veg, budgetFood) {
  const main = pick(items, MAIN, veg, budgetFood);
  if (!main) return null;
  const plate = [main];
  let cost = main.price;
  const dessert = pick(items.filter((i) => i.isVeg), DESSERT, true, budgetFood - cost);
  if (dessert) { plate.push(dessert); cost += dessert.price; }
  const side = pick(items, SIDE, veg, budgetFood - cost);
  if (side && !main.name.match(/meals|thali|combo/i)) { plate.push(side); cost += side.price; }
  return { items: plate.map((i) => ({ id: i.id, name: i.name, price: i.price, isVeg: i.isVeg })), retail: cost };
}

export function eligibility(brief, settings, now = new Date()) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const reasons = [];
  if (!s.eventOrders) reasons.push("not taking event orders");
  if (brief.headcount < s.minHeadcount) reasons.push(`minimum ${s.minHeadcount} people`);
  const day = brief.eventTime?.slice(0, 10);
  if (day && s.blockedDates.includes(day)) reasons.push("date blocked by restaurant");
  const notice = brief.headcount > s.bigOrderThreshold ? s.bigOrderNoticeHours : s.noticeHours;
  if (brief.eventTime && hoursUntil(brief.eventTime, now) < notice) reasons.push(`needs ${notice} hours' notice`);
  return { ok: reasons.length === 0, reasons, settings: s };
}

// candidates: [{ restaurant, menu, settings, bookedOnDay }]
export function buildQuotes(brief, candidates, now = new Date()) {
  const usable = [];
  const excluded = [];
  for (const c of candidates) {
    const el = eligibility(brief, c.settings, now);
    const items = flattenMenu(c.menu);
    const s = el.settings;
    const dayLeft = Math.max(0, s.maxPerDay - (c.bookedOnDay || 0));
    const capacity = Math.min(s.maxPerSlot, dayLeft);
    // The food budget is what is left of the per-head budget after packing, GST and fees.
    const foodBudgetEvent = ((brief.budgetPerHead || 9999) - PACKAGING_PER_HEAD - EVENT_FEE / brief.headcount - 4) / (1 + GST_FOOD_RATE);
    const retailBudget = foodBudgetEvent / (1 - s.eventDiscount);
    const vegPlate = plateFor(items, true, retailBudget);
    const nonVegPlate = brief.nonVegCount > 0 ? plateFor(items, false, retailBudget) : null;
    const reasons = [...el.reasons];
    if (!vegPlate) reasons.push("no veg meal within budget");
    if (capacity <= 0) reasons.push("fully booked that day");
    if (reasons.length) { excluded.push({ restaurant: c.restaurant, reasons }); continue; }
    usable.push({ ...c, s, capacity, vegPlate, nonVegPlate });
  }

  const combos = [];
  const sorted = [...usable].sort((a, b) => (b.restaurant.avgRating || 0) - (a.restaurant.avgRating || 0));
  for (const a of sorted) {
    if (a.capacity >= brief.headcount) combos.push([a]);
  }
  for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length; j++) {
    const a = sorted[i], b = sorted[j];
    const needsPair = a.capacity < brief.headcount || b.capacity < brief.headcount || (brief.nonVegCount > 0 && (!a.nonVegPlate || !b.nonVegPlate));
    if (needsPair && a.capacity + b.capacity >= brief.headcount) combos.push([a, b]);
  }
  for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length; j++) for (let k = j + 1; k < sorted.length; k++) {
    const t = [sorted[i], sorted[j], sorted[k]];
    const cap = t.reduce((x, r) => x + r.capacity, 0);
    if (t.every((r) => r.capacity < brief.headcount) && sorted[i].capacity + sorted[j].capacity < brief.headcount && cap >= brief.headcount) combos.push(t);
  }

  const quotes = combos.map((combo) => priceCombo(brief, combo)).filter(Boolean)
    .sort((a, b) => (a.withinBudget === b.withinBudget ? 0 : a.withinBudget ? -1 : 1) || a.allInPerHead - b.allInPerHead);
  const chosen = [];
  const seen = new Set();
  for (const q of quotes) {
    const key = q.parts.map((p) => p.restaurantId).sort().join("+");
    const lead = q.parts[0].restaurantId;
    if (seen.has(key) || chosen.some((c) => c.parts[0].restaurantId === lead)) continue;
    seen.add(key); chosen.push(q);
    if (chosen.length === 3) break;
  }
  chosen.forEach((q, i) => { q.id = "Q" + (i + 1); q.label = ["Option A", "Option B", "Option C"][i]; });
  return { quotes: chosen, excluded };
}

function priceCombo(brief, combo) {
  // Veg-only kitchens take veg heads first; mixed kitchens take the rest.
  const ordered = [...combo].sort((a, b) => (a.nonVegPlate ? 1 : 0) - (b.nonVegPlate ? 1 : 0));
  let vegLeft = brief.vegCount, nvLeft = brief.nonVegCount;
  let foodTotal = 0, retailTotal = 0;
  const out = [];
  for (let i = 0; i < ordered.length; i++) {
    const r = ordered[i];
    const isLast = i === ordered.length - 1;
    let veg, nonVeg;
    if (!r.nonVegPlate) { veg = Math.min(vegLeft, r.capacity); nonVeg = 0; }
    else if (isLast) { veg = vegLeft; nonVeg = nvLeft; }
    else {
      const heads = Math.min(r.capacity, vegLeft + nvLeft);
      nonVeg = Math.min(nvLeft, Math.round(heads * nvLeft / (vegLeft + nvLeft)));
      veg = heads - nonVeg;
    }
    if (veg + nonVeg > r.capacity) return null;
    vegLeft -= veg; nvLeft -= nonVeg;
    const heads = veg + nonVeg;
    if (heads === 0) return null;
    const vegRetail = r.vegPlate.retail, nvRetail = r.nonVegPlate ? r.nonVegPlate.retail : 0;
    const vegEvent = round(vegRetail * (1 - r.s.eventDiscount));
    const nvEvent = r.nonVegPlate ? round(nvRetail * (1 - r.s.eventDiscount)) : 0;
    const food = veg * vegEvent + nonVeg * nvEvent;
    foodTotal += food; retailTotal += veg * vegRetail + nonVeg * nvRetail;
    out.push({
      restaurantId: r.restaurant.id, restaurantName: r.restaurant.name, area: r.restaurant.areaName,
      rating: r.restaurant.avgRating, optedIn: !!r.s.optedIn, heads, vegHeads: veg, nonVegHeads: nonVeg,
      vegPlate: { ...r.vegPlate, eventPrice: vegEvent }, nonVegPlate: r.nonVegPlate ? { ...r.nonVegPlate, eventPrice: nvEvent } : null,
      discount: r.s.eventDiscount, food,
    });
  }
  if (vegLeft > 0 || nvLeft > 0) return null;
  const plan = deliveryPlan(brief.eventTime || new Date().toISOString(), brief.headcount);
  const riders = plan.waves.reduce((x, w) => x + w.riders, 0) * combo.length;
  const delivery = riders * RIDER_COST_PER_TRIP;
  const packaging = PACKAGING_PER_HEAD * brief.headcount;
  const gst = round(foodTotal * GST_FOOD_RATE);
  const total = foodTotal + packaging + gst + delivery + EVENT_FEE;
  const allInPerHead = round(total / brief.headcount);
  return {
    parts: out, foodTotal, retailFoodTotal: round(retailTotal), packaging, gst, delivery, riders, fee: EVENT_FEE,
    total: round(total), allInPerHead, withinBudget: !brief.budgetPerHead || allInPerHead <= brief.budgetPerHead,
  };
}
