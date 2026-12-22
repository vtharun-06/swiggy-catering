import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBrief } from "../src/domain/brief.js";
import { checkHeadcountChange, cancellationCharge, priceLockInfo, deliveryPlan } from "../src/domain/rules.js";
import { splitPayment } from "../src/domain/money.js";
import { buildQuotes, flattenMenu, normalisePrice, DEFAULT_SETTINGS } from "../src/domain/quotes.js";
import { createDemoSwiggy } from "../src/swiggy/demo.js";
import { DEMO_SETTINGS } from "../src/swiggy/demo-data.js";

const NOW = new Date(2026, 11, 18, 17, 0);
const H = 3600 * 1000;
const at = (hours) => new Date(NOW.getTime() + hours * H).toISOString();

test("parses a one-line brief", () => {
  const b = parseBrief("Fest dinner, 15 Jan 8 pm, 450 people, 70% veg, 20 Jain, ₹180 per head, Main Auditorium", NOW);
  assert.equal(b.headcount, 450); assert.equal(b.vegCount, 315); assert.equal(b.nonVegCount, 135);
  assert.equal(b.jainCount, 20); assert.equal(b.budgetPerHead, 180); assert.equal(b.venue, "Main Auditorium");
  const d = new Date(b.eventTime); assert.equal(d.getFullYear(), 2027); assert.equal(d.getMonth(), 0); assert.equal(d.getDate(), 15); assert.equal(d.getHours(), 20);
  assert.deepEqual(b.missing, []);
});
test("brief reports missing fields", () => {
  assert.deepEqual(parseBrief("Dinner for the club", NOW).missing, ["headcount", "date", "budget per head"]);
});
test("Jain and vegan people count as veg", () => {
  const b = parseBrief("Lunch, 2 Feb 1 pm, 100 people, 10% veg, 15 Jain, 10 vegan, Rs 150 per head", NOW);
  assert.equal(b.vegCount, 25);
});

test("headcount: ±10% allowed until 48 hours before", () => {
  assert.equal(checkHeadcountChange(450, 495, at(100), NOW).ok, true);
  assert.equal(checkHeadcountChange(450, 405, at(100), NOW).ok, true);
  const big = checkHeadcountChange(450, 500, at(100), NOW);
  assert.equal(big.ok, false); assert.equal(big.needsRestaurantApproval, true);
  const late = checkHeadcountChange(450, 460, at(30), NOW);
  assert.equal(late.ok, false); assert.equal(late.needsTopUp, true);
});
test("cancellation slabs", () => {
  assert.equal(cancellationCharge(at(200), 1000, NOW).charge, 0);
  assert.equal(cancellationCharge(at(100), 1000, NOW).charge, 250);
  assert.equal(cancellationCharge(at(30), 1000, NOW).charge, 500);
  assert.equal(cancellationCharge(at(10), 1000, NOW).charge, 1000);
});
test("price lock within 14 days only", () => {
  assert.equal(priceLockInfo(at(24 * 10), NOW).locked, true);
  assert.equal(priceLockInfo(at(24 * 20), NOW).locked, false);
});
test("delivery plan: 3 waves, ready 60 minutes before, eat within 4 hours", () => {
  const p = deliveryPlan(at(100), 450);
  assert.equal(p.waves.length, 3);
  assert.equal(p.waves.reduce((x, w) => x + w.meals, 0), 450);
  assert.equal(new Date(at(100)) - new Date(p.readyBy), 60 * 60000);
  assert.equal(new Date(p.eatBy) - new Date(p.readyBy), 4 * H);
});
test("payment split: 10% commission, fee waived, 50% advance", () => {
  const s = splitPayment(81000);
  assert.equal(s.commission, 8100); assert.equal(s.swiggyRevenue, 8100); assert.equal(s.restaurantPayout, 72900);
  assert.equal(s.advance, 36450); assert.equal(s.balance, 36450);
});
test("price normalisation guards against paise", () => {
  assert.equal(normalisePrice(180), 180); assert.equal(normalisePrice(18000), 180);
});

async function candidates(swiggy) {
  const rs = (await swiggy.callTool("search_restaurants", { query: "" })).data.restaurants.filter((r) => r.availabilityStatus === "OPEN");
  const out = [];
  for (const r of rs) out.push({ restaurant: r, menu: (await swiggy.callTool("get_restaurant_menu", { restaurantId: r.id, pageSize: 8 })).data, settings: { ...DEFAULT_SETTINGS, ...DEMO_SETTINGS[r.id] } });
  return out;
}
test("builds up to 3 quotes that cover every head, within budget, respecting capacity", async () => {
  const b = parseBrief("Fest dinner, 15 Jan 8 pm, 450 people, 70% veg, 20 Jain, ₹180 per head, Main Auditorium", NOW);
  const { quotes } = buildQuotes(b, await candidates(createDemoSwiggy()), NOW);
  assert.ok(quotes.length >= 1 && quotes.length <= 3);
  for (const q of quotes) {
    assert.equal(q.parts.reduce((x, p) => x + p.heads, 0), 450);
    assert.equal(q.parts.reduce((x, p) => x + p.vegHeads, 0), 315);
    assert.ok(q.allInPerHead <= 180);
    for (const p of q.parts) if (p.nonVegHeads > 0) assert.ok(p.nonVegPlate);
  }
});
test("excludes restaurants that are not taking event orders or are blocked that day", async () => {
  const b = parseBrief("Lunch, 15 Jan 1 pm, 100 people, 50% veg, ₹200 per head, Hall A", NOW);
  const c = await candidates(createDemoSwiggy());
  c.find((x) => x.restaurant.id === "demo_r2").settings.blockedDates = ["2027-01-15"];
  const { excluded } = buildQuotes(b, c, NOW);
  assert.ok(excluded.find((x) => x.restaurant.id === "demo_r5").reasons.includes("not taking event orders"));
  assert.ok(excluded.find((x) => x.restaurant.id === "demo_r2").reasons.includes("date blocked by restaurant"));
});
test("demo Swiggy enforces the ₹1,000 cap and one restaurant per cart", async () => {
  const s = createDemoSwiggy();
  const menu = (await s.callTool("get_restaurant_menu", { restaurantId: "demo_r1" })).data;
  const biryani = flattenMenu(menu).find((i) => /Chicken Dum/.test(i.name));
  await s.callTool("update_food_cart", { restaurantId: "demo_r1", cartItems: [{ menu_item_id: biryani.id, quantity: 10 }] });
  const r = await s.callTool("place_food_order", { addressId: "addr_demo_1" });
  assert.equal(r.success, false); assert.match(r.error.message, /cap/);
  const m2 = flattenMenu((await s.callTool("get_restaurant_menu", { restaurantId: "demo_r2" })).data)[0];
  await s.callTool("update_food_cart", { restaurantId: "demo_r2", cartItems: [{ menu_item_id: m2.id, quantity: 1 }] });
  const cart = (await s.callTool("get_food_cart", {})).data.data;
  assert.equal(cart.restaurant.id, "demo_r2"); assert.equal(cart.item_count, 1);
});

import { briefFromForm } from "../src/domain/brief.js";
test("event form: valid form builds the brief, with special requests", () => {
  const now = new Date("2026-12-18T10:00:00Z");
  const { brief, errors } = briefFromForm({ name: "Fest dinner", meal: "dinner", eventTime: "2027-01-15T14:30:00Z", headcount: "450", vegCount: "315", jainCount: "20", veganCount: "5", budgetPerHead: "180", venue: "Main Auditorium", specialRequests: "  Less spicy  " }, now);
  assert.equal(errors, null);
  assert.equal(brief.nonVegCount, 135); assert.equal(brief.jainCount, 20); assert.equal(brief.specialRequests, "Less spicy"); assert.equal(brief.parsedBy, "form");
});
test("event form: every required field and limit is checked", () => {
  const now = new Date("2026-12-18T10:00:00Z");
  assert.deepEqual(Object.keys(briefFromForm({}, now).errors).sort(), ["budgetPerHead", "eventTime", "headcount", "meal", "name", "vegCount", "venue"]);
  const e = briefFromForm({ name: "X", meal: "lunch", eventTime: "2026-12-17T10:00:00Z", headcount: "100", vegCount: "120", budgetPerHead: "10", venue: "Hall", specialRequests: "a".repeat(501) }, now).errors;
  assert.ok(e.eventTime && e.vegCount && e.budgetPerHead && e.specialRequests);
  assert.ok(briefFromForm({ name: "X", meal: "lunch", eventTime: "2027-01-01T10:00:00Z", headcount: "100", vegCount: "10", jainCount: "8", veganCount: "5", budgetPerHead: "150", venue: "Hall" }, now).errors.jainCount);
  assert.ok(briefFromForm({ name: "X", meal: "lunch", eventTime: "2027-01-01T10:00:00Z", headcount: "100.5", vegCount: "10", budgetPerHead: "150", venue: "Hall" }, now).errors.headcount);
});
