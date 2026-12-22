import { test } from "node:test";
import assert from "node:assert/strict";
import { validatePackage, validatePicks, packageFit, packageQuote, customQuote, demoPackagesFor, packagePreview } from "../src/domain/packages.js";
import { normaliseIndianMobile } from "../src/domain/contact.js";
import { briefFromForm } from "../src/domain/brief.js";
import { flattenMenu } from "../src/domain/quotes.js";
import { DEMO_RESTAURANTS } from "../src/swiggy/demo-data.js";

const NOW = new Date(2026, 11, 18, 17, 0);
const menu = flattenMenu({ categories: DEMO_RESTAURANTS[0].menu });
const veg = menu.filter((i) => i.isVeg), nv = menu.filter((i) => !i.isVeg);
const brief = { name: "Fest", headcount: 200, vegCount: 120, nonVegCount: 80, budgetPerHead: 220, eventTime: new Date(NOW.getTime() + 10 * 86400000).toISOString() };
const good = { name: "Classic", pricePerHead: 150, minHeadcount: 50, slots: [{ name: "Main", pick: 1, dishIds: [nv[0].id, veg[0].id] }, { name: "Dessert", pick: 1, dishIds: [veg[veg.length - 1].id] }] };

test("package: a valid package is saved with dish details from the menu", () => {
  const { pkg, errors } = validatePackage(good, menu);
  assert.equal(errors, null); assert.equal(pkg.slots[0].dishes[0].name, nv[0].name); assert.equal(pkg.slots[0].dishes[0].isVeg, false);
});
test("package: every bad field is reported", () => {
  const { errors } = validatePackage({ name: "", pricePerHead: 20.5, minHeadcount: 5, slots: [{ name: "", pick: 3, dishIds: ["nope"] }] }, menu);
  const all = errors.join(" | ");
  for (const re of [/name/, /Price per head/, /Minimum headcount/, /Name slot 1/, /not on your menu/, /at least one dish/]) assert.match(all, re);
});
test("package: no slots, too many slots, pick more than the pool, veg-only with non-veg", () => {
  assert.match(validatePackage({ ...good, slots: [] }, menu).errors.join(), /at least one slot/);
  assert.match(validatePackage({ ...good, slots: Array(9).fill(good.slots[1]) }, menu).errors.join(), /at most 8/);
  assert.match(validatePackage({ ...good, slots: [{ name: "Main", pick: 3, dishIds: [veg[0].id] }] }, menu).errors.join(), /pick 3 from a pool of 1/);
  assert.match(validatePackage({ ...good, vegOnly: true }, menu).errors.join(), /veg-only/);
});
test("picks: exactly N per slot, only from that slot", () => {
  const { pkg } = validatePackage(good, menu);
  assert.equal(validatePicks(pkg, { 0: [nv[0].id], 1: [veg[veg.length - 1].id] }).errors, null);
  assert.match(validatePicks(pkg, { 0: [], 1: [veg[veg.length - 1].id] }).errors[0], /pick exactly 1/);
  assert.match(validatePicks(pkg, { 0: [veg[veg.length - 1].id], 1: [veg[veg.length - 1].id] }).errors[0], /only dishes from this package/);
  assert.match(validatePicks(pkg, { 0: [nv[0].id, veg[0].id], 1: [veg[veg.length - 1].id] }).errors[0], /pick exactly 1 \(you picked 2\)/);
});
test("package quote: price per head × headcount, all-in adds GST, packing, delivery, no fee", () => {
  const { pkg } = validatePackage(good, menu);
  const { chosen } = validatePicks(pkg, { 0: [nv[0].id], 1: [veg[veg.length - 1].id] });
  const q = packageQuote(brief, { id: "demo_r1", name: "M" }, {}, pkg, chosen);
  assert.equal(q.kind, "package"); assert.equal(q.foodTotal, 150 * 200); assert.equal(q.gst, 1500); assert.equal(q.packaging, 1600); assert.equal(q.fee, 0);
  assert.equal(q.total, q.foodTotal + q.gst + q.packaging + q.delivery);
  assert.equal(q.parts[0].heads, 200); assert.equal(q.parts[0].nonVegHeads, 80);
  assert.equal(packagePreview(brief, pkg).allInPerHead, q.allInPerHead);
  assert.deepEqual(q.parts[0].package.picks, { 0: [String(nv[0].id)], 1: [String(veg[veg.length - 1].id)] });
});
test("veg-only package gives everyone the veg menu", () => {
  const { pkg } = validatePackage({ ...good, vegOnly: true, slots: [{ name: "Main", pick: 1, dishIds: [veg[0].id] }] }, menu);
  const q = packageQuote(brief, { id: "r", name: "R" }, {}, pkg, validatePicks(pkg, { 0: [veg[0].id] }).chosen);
  assert.equal(q.parts[0].vegHeads, 200); assert.equal(q.parts[0].nonVegPlate, null);
});
test("package fit: package minimum and restaurant rules both apply", () => {
  const { pkg } = validatePackage({ ...good, minHeadcount: 300 }, menu);
  assert.deepEqual(packageFit(brief, pkg, { minHeadcount: 20, noticeHours: 24, bigOrderNoticeHours: 48 }, NOW).reasons, ["package minimum 300 people"]);
  assert.ok(packageFit(brief, validatePackage(good, menu).pkg, { eventOrders: false }, NOW).reasons.includes("not taking event orders"));
});
test("custom quote: restaurant price for everyone, dishes listed", () => {
  const q = customQuote(brief, { id: "r", name: "R" }, {}, { pricePerHead: 150, menu: "Rice, sambar\navial" });
  assert.equal(q.kind, "custom"); assert.equal(q.foodTotal, 30000); assert.deepEqual(q.parts[0].custom.menu, ["Rice", "sambar", "avial"]);
});
test("demo packages exist for every demo restaurant that takes event orders, and are valid", () => {
  for (const r of DEMO_RESTAURANTS.slice(0, 4)) {
    const items = flattenMenu({ categories: r.menu });
    const p = demoPackagesFor(items);
    assert.ok(p.length >= 1, r.name);
    for (const x of p) assert.equal(validatePackage({ ...x, slots: x.slots.map((s) => ({ name: s.name, pick: s.pick, dishIds: s.dishes.map((d) => d.id) })) }, items).errors, null);
  }
});
test("Indian mobile numbers", () => {
  assert.equal(normaliseIndianMobile("9876543210"), "9876543210");
  assert.equal(normaliseIndianMobile("+91 98765 43210"), "9876543210");
  assert.equal(normaliseIndianMobile("09876543210"), "9876543210");
  assert.equal(normaliseIndianMobile("919876543210"), "9876543210");
  for (const bad of ["5876543210", "98765", "98765432101", "", null, "abcdefghij"]) assert.equal(normaliseIndianMobile(bad), null, String(bad));
});
test("form: campus rules kept, limited to 300 characters", () => {
  const f = { name: "X", meal: "dinner", eventTime: new Date(NOW.getTime() + 86400000).toISOString(), headcount: 100, vegCount: 50, budgetPerHead: 200, venue: "Hall" };
  assert.equal(briefFromForm({ ...f, campusRules: " No gas " }, NOW).brief.campusRules, "No gas");
  assert.ok(briefFromForm({ ...f, campusRules: "x".repeat(301) }, NOW).errors.campusRules);
});
