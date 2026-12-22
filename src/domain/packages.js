// Build-your-own event packages: a restaurant sets slots (e.g. pick 1 main, 1 dessert) and a pool of
// dishes per slot at one price per head. The committee picks dishes; the result becomes a quote option
// with the same shape as auto-built quotes, so vote, lock, payment, headcount and the PDF all work on it.
import { PACKAGING_PER_HEAD, GST_FOOD_RATE, EVENT_FEE, round } from "./money.js";
import { deliveryPlan } from "./rules.js";
import { eligibility } from "./quotes.js";

const RIDER_COST_PER_TRIP = 60; // same demo assumption as auto quotes
const MAX_SLOTS = 8;
const MAX_NAME = 60;

// Checks a package a restaurant wants to save. menuItems: the restaurant's flattened menu.
// Returns { pkg, errors } with errors as a list of plain sentences.
export function validatePackage(input = {}, menuItems = []) {
  const errors = [];
  const byId = new Map(menuItems.map((i) => [String(i.id), i]));
  const name = String(input.name || "").trim();
  const price = Number(input.pricePerHead);
  const minHeadcount = input.minHeadcount === "" || input.minHeadcount == null ? 20 : Number(input.minHeadcount);
  const vegOnly = !!input.vegOnly;
  if (!name) errors.push("Give the package a name.");
  else if (name.length > MAX_NAME) errors.push(`Keep the package name under ${MAX_NAME} characters.`);
  if (!Number.isInteger(price) || price < 50 || price > 2000) errors.push("Price per head must be a whole number from ₹50 to ₹2,000.");
  if (!Number.isInteger(minHeadcount) || minHeadcount < 20 || minHeadcount > 2000) errors.push("Minimum headcount must be a whole number from 20 to 2,000.");
  const slotsIn = Array.isArray(input.slots) ? input.slots : [];
  if (!slotsIn.length) errors.push("Add at least one slot, e.g. Main.");
  if (slotsIn.length > MAX_SLOTS) errors.push(`Use at most ${MAX_SLOTS} slots.`);
  const slots = slotsIn.slice(0, MAX_SLOTS).map((s, i) => {
    const sname = String(s?.name || "").trim();
    const pickN = Number(s?.pick);
    const ids = [...new Set((Array.isArray(s?.dishIds) ? s.dishIds : []).map(String))];
    const label = sname || `Slot ${i + 1}`;
    if (!sname) errors.push(`Name slot ${i + 1}, e.g. Starter or Dessert.`);
    else if (sname.length > MAX_NAME) errors.push(`Keep slot names under ${MAX_NAME} characters.`);
    const dishes = [];
    for (const id of ids) {
      const it = byId.get(id);
      if (!it) { errors.push(`${label}: a dish is not on your menu.`); continue; }
      dishes.push({ id: String(it.id), name: it.name, isVeg: it.isVeg === true, menuPrice: it.price, isBestseller: !!it.isBestseller });
    }
    if (!dishes.length) errors.push(`${label}: add at least one dish to the pool.`);
    if (!Number.isInteger(pickN) || pickN < 1) errors.push(`${label}: guests must pick at least 1 dish.`);
    else if (dishes.length && pickN > dishes.length) errors.push(`${label}: guests can't pick ${pickN} from a pool of ${dishes.length}.`);
    if (vegOnly && dishes.some((d) => !d.isVeg)) errors.push(`${label}: a veg-only package can't include non-veg dishes.`);
    return { name: sname, pick: pickN, dishes };
  });
  if (errors.length) return { pkg: null, errors };
  return {
    errors: null,
    pkg: { id: input.id || null, name, pricePerHead: price, minHeadcount, vegOnly, slots },
  };
}

// Checks the committee's dish picks. picks: { [slotIndex]: [dishId, ...] }.
export function validatePicks(pkg, picks = {}) {
  const errors = [];
  const chosen = [];
  pkg.slots.forEach((s, i) => {
    const ids = [...new Set((Array.isArray(picks[i]) ? picks[i] : []).map(String))];
    const dishes = ids.map((id) => s.dishes.find((d) => d.id === id));
    if (dishes.some((d) => !d)) errors.push(`${s.name}: pick only dishes from this package.`);
    else if (ids.length !== s.pick) errors.push(`${s.name}: pick exactly ${s.pick} (you picked ${ids.length}).`);
    else chosen.push({ slot: s.name, dishes });
  });
  return { errors: errors.length ? errors : null, chosen };
}

// Which packages a committee can use for this event, with the reason when it can't.
export function packageFit(brief, pkg, settings, now = new Date()) {
  const el = eligibility(brief, settings, now);
  const reasons = [...el.reasons];
  if (brief.headcount < pkg.minHeadcount) reasons.push(`package minimum ${pkg.minHeadcount} people`);
  return { ok: reasons.length === 0, reasons };
}

function pricing(brief, foodTotal, restaurants = 1) {
  const plan = deliveryPlan(brief.eventTime || new Date().toISOString(), brief.headcount);
  const riders = plan.waves.reduce((x, w) => x + w.riders, 0) * restaurants;
  const delivery = riders * RIDER_COST_PER_TRIP;
  const packaging = PACKAGING_PER_HEAD * brief.headcount;
  const gst = round(foodTotal * GST_FOOD_RATE);
  const total = round(foodTotal + packaging + gst + delivery + EVENT_FEE);
  const allInPerHead = round(total / brief.headcount);
  return { foodTotal, packaging, gst, delivery, riders, fee: EVENT_FEE, total, allInPerHead, withinBudget: !brief.budgetPerHead || allInPerHead <= brief.budgetPerHead };
}

// All-in price per head shown live while the committee picks dishes.
export function packagePreview(brief, pkg) {
  const p = pricing(brief, pkg.pricePerHead * brief.headcount);
  return { allInPerHead: p.allInPerHead, total: p.total, withinBudget: p.withinBudget };
}

// Turns a package + picks into a quote option. restaurant: { id, name, areaName, avgRating }.
export function packageQuote(brief, restaurant, settings, pkg, chosen) {
  const all = chosen.flatMap((c) => c.dishes);
  const vegItems = all.filter((d) => d.isVeg);
  const nonVegHeads = pkg.vegOnly ? 0 : brief.nonVegCount;
  const vegHeads = brief.headcount - nonVegHeads;
  const item = (d) => ({ id: d.id, name: d.name, price: d.menuPrice, isVeg: d.isVeg });
  const retail = (list) => list.reduce((x, d) => x + (d.menuPrice || 0), 0);
  const foodTotal = pkg.pricePerHead * brief.headcount;
  const part = {
    restaurantId: restaurant.id, restaurantName: restaurant.name, area: restaurant.areaName, rating: restaurant.avgRating,
    optedIn: !!settings?.optedIn, heads: brief.headcount, vegHeads, nonVegHeads,
    vegPlate: { items: vegItems.map(item), retail: retail(vegItems), eventPrice: pkg.pricePerHead },
    nonVegPlate: nonVegHeads ? { items: all.map(item), retail: retail(all), eventPrice: pkg.pricePerHead } : null,
    discount: 0, food: foodTotal,
    package: { id: pkg.id, name: pkg.name, slots: chosen.map((c) => ({ slot: c.slot, dishes: c.dishes.map((d) => ({ name: d.name, isVeg: d.isVeg })) })), picks: Object.fromEntries(chosen.map((c, i) => [i, c.dishes.map((d) => d.id)])) },
  };
  const retailFoodTotal = vegHeads * part.vegPlate.retail + nonVegHeads * (part.nonVegPlate?.retail || 0);
  return { kind: "package", parts: [part], retailFoodTotal: round(retailFoodTotal), ...pricing(brief, foodTotal) };
}

// Turns a restaurant's reply to a custom request into a quote option.
export function customQuote(brief, restaurant, settings, reply) {
  const lines = String(reply.menu || "").split(/\n|,/).map((s) => s.trim()).filter(Boolean).slice(0, 12);
  const items = lines.map((name, i) => ({ id: `custom_${i}`, name, price: 0, isVeg: null }));
  const foodTotal = reply.pricePerHead * brief.headcount;
  const part = {
    restaurantId: restaurant.id, restaurantName: restaurant.name, area: restaurant.areaName, rating: restaurant.avgRating,
    optedIn: !!settings?.optedIn, heads: brief.headcount, vegHeads: brief.headcount, nonVegHeads: 0,
    vegPlate: { items, retail: reply.pricePerHead, eventPrice: reply.pricePerHead }, nonVegPlate: null, discount: 0, food: foodTotal,
    custom: { menu: lines, note: reply.note || "" },
  };
  return { kind: "custom", parts: [part], retailFoodTotal: foodTotal, ...pricing(brief, foodTotal) };
}

// Starter packages for demo restaurants, built from their own menus so every dish exists.
export function demoPackagesFor(menuItems) {
  const veg = menuItems.filter((i) => i.isVeg);
  const nonVeg = menuItems.filter((i) => !i.isVeg);
  const dessertRe = /payasam|pradhaman|halwa|jamun|kheer|ice cream|dessert/i;
  const desserts = veg.filter((i) => dessertRe.test(i.name));
  const vegMains = veg.filter((i) => !dessertRe.test(i.name));
  if (!vegMains.length) return [];
  const avg = (l) => l.reduce((x, i) => x + i.price, 0) / (l.length || 1);
  const out = [];
  // Mains are rice, biryani, meals and combos; sides are the other savoury veg dishes. A dish sits in one course only.
  const mainRe = /biryani|meals|thali|rice|pulao|combo|mandi|noodles|parotta/i;
  const vegMainDishes = vegMains.filter((i) => mainRe.test(i.name));
  const sides = vegMains.filter((i) => !mainRe.test(i.name)).slice(0, 4);
  const nvMains = nonVeg.filter((i) => mainRe.test(i.name));
  const mainPool = [...(nvMains.length ? nvMains : nonVeg), ...(vegMainDishes.length ? vegMainDishes : vegMains.filter((i) => !sides.includes(i)))].slice(0, 6);
  const slots = [{ name: "Main", pick: 1, dishIds: mainPool.map((i) => i.id) }];
  if (sides.length && mainPool.length) slots.push({ name: "Side", pick: 1, dishIds: sides.map((i) => i.id) });
  if (desserts.length) slots.push({ name: "Dessert", pick: 1, dishIds: desserts.map((i) => i.id) });
  const classicPrice = Math.max(50, Math.round((avg(mainPool) + (desserts.length ? avg(desserts) : 0)) * 0.8 / 5) * 5);
  out.push({ id: "pkg_classic", name: "Fest Dinner Classic", pricePerHead: classicPrice, minHeadcount: 50, vegOnly: !nonVeg.length, slots });
  if (vegMains.length > 1) {
    const vslots = [{ name: "Main", pick: 1, dishIds: vegMains.slice(0, 4).map((i) => i.id) }];
    if (desserts.length) vslots.push({ name: "Dessert", pick: 1, dishIds: desserts.map((i) => i.id) });
    const vegPrice = Math.max(50, Math.round((avg(vegMains.slice(0, 4)) + (desserts.length ? avg(desserts) : 0)) * 0.75 / 5) * 5);
    out.push({ id: "pkg_veg", name: "Veg Value Box", pricePerHead: vegPrice, minHeadcount: 50, vegOnly: true, slots: vslots });
  }
  return out.map((p) => { const v = validatePackage(p, menuItems).pkg; return v && { ...v, id: p.id }; }).filter(Boolean);
}
