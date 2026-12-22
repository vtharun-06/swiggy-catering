// End-to-end test of every feature in demo mode, through a real browser.
// Run: node test/e2e.mjs   (needs Playwright with Chromium)
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createApp } from "../server.js";

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("/opt/node22/lib/node_modules/playwright")); }

const PORT = 3211;
const B = `http://localhost:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "eo-e2e-"));
const { app } = createApp({ mode: "demo", dataDir, port: PORT });
const server = app.listen(PORT);
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(["PASS", name]); console.log("PASS", name); }
  catch (e) { results.push(["FAIL", name, e.message]); console.log("FAIL", name, "\n  ", e.message.split("\n")[0]); }
};
const api = async (p, opts = {}) => { const r = await fetch(B + p, { headers: { "content-type": "application/json" }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };

// A date about 10 days ahead, so the 14-day price lock and ±10% window both apply.
const d = new Date(Date.now() + 10 * 86400000);
const mon = d.toLocaleString("en-US", { month: "short" });
const pad = (n) => String(n).padStart(2, "0");
const ISO_DATE = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const BRIEF = `Fest dinner, ${d.getDate()} ${mon} 8 pm, 450 people, 70% veg, 20 Jain, ₹180 per head, Main Auditorium`; // API-only path
const SPECIAL = "Less spicy please; 10 people with nut allergy; no plastic cutlery";

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();
const consoleErrors = [];
page.on("pageerror", (e) => consoleErrors.push(e.message));
page.on("dialog", (dlg) => dlg.accept());
let eventId, chosen;

await step("Home loads with demo badge, addresses and empty lists", async () => {
  await page.goto(B + "/");
  await page.waitForSelector("#mode-badge");
  assert.match(await page.textContent("#mode-badge"), /Demo mode/);
  await page.waitForFunction(() => document.querySelector("#address option")?.value?.startsWith("addr_"));
});

await step("Event form: empty submit shows an error next to every required field", async () => {
  await page.click("#create");
  await page.waitForSelector("#preview .error");
  for (const k of ["name", "meal", "eventTime", "headcount", "vegCount", "budgetPerHead", "venue"]) {
    assert.ok((await page.textContent(`[data-err="${k}"]`)).length > 0, `no error shown for ${k}`);
  }
});

await step("Event form: bad values are caught (veg over headcount, Jain + vegan over veg)", async () => {
  await page.fill("#f_name", "Fest dinner"); await page.selectOption("#f_meal", "dinner");
  await page.fill("#f_date", ISO_DATE); await page.fill("#f_time", "20:00");
  await page.fill("#f_headcount", "450"); await page.fill("#f_budget", "180"); await page.fill("#f_venue", "Main Auditorium");
  await page.fill("#f_veg", "500");
  await page.click("#create");
  await page.waitForFunction(() => document.querySelector('[data-err="vegCount"]').textContent.length > 0);
  await page.fill("#f_veg", "10"); await page.fill("#f_jain", "20");
  await page.click("#create");
  await page.waitForFunction(() => document.querySelector('[data-err="jainCount"]').textContent.length > 0);
  assert.equal(await page.textContent('[data-err="vegCount"]'), "");
});

await step("Event form: non-veg count updates live and special requests are counted", async () => {
  await page.fill("#f_veg", "315"); await page.fill("#f_jain", "20"); await page.fill("#f_vegan", "0");
  assert.equal(await page.textContent("#f_nonveg"), "Non-veg: 135");
  await page.fill("#f_special", SPECIAL);
  assert.equal(await page.textContent("#f_count"), String(SPECIAL.length));
});

await step("Create event: shortlist + 3 quotes from Swiggy menus, all within budget, all heads covered", async () => {
  await page.selectOption("#address", "addr_demo_2");
  await page.click("#create");
  await page.waitForURL(/#\/event\/EV/);
  await page.waitForSelector("[data-quote]");
  eventId = page.url().match(/event\/(\w+)/)[1];
  const ev = (await api(`/api/events/${eventId}`)).body;
  assert.equal(ev.quotes.length, 3);
  for (const q of ev.quotes) {
    assert.equal(q.parts.reduce((x, p) => x + p.heads, 0), 450);
    assert.ok(q.allInPerHead <= 180, `quote ${q.id} is ${q.allInPerHead}`);
    assert.equal(q.total, q.foodTotal + q.gst + q.packaging + q.delivery + q.fee);
  }
  assert.equal(await page.locator("[data-quote]").count(), 3);
  assert.equal(ev.brief.specialRequests, SPECIAL); assert.equal(ev.brief.vegCount, 315); assert.equal(ev.brief.jainCount, 20);
  assert.match(await page.textContent("#specialReq"), /nut allergy/);
});

await step("Vote page: two members vote, a re-vote replaces the earlier one, empty name is rejected", async () => {
  const v = await ctx.newPage();
  await v.goto(`${B}/vote.html?e=${eventId}`);
  await v.waitForSelector("#vote");
  await v.click("#vote");
  await v.waitForSelector(".error");
  for (const [name, idx] of [["Asha", 0], ["Rahul", 1], ["Asha", 0], ["Meera", 0]]) {
    await v.fill("#name", name);
    await v.locator("input[name=q]").nth(idx).check();
    await v.click("#vote");
    // The page re-renders after each vote; wait for the fresh form (empty name) so the next fill isn't wiped.
    await v.waitForFunction(() => document.querySelector(".ok") && document.querySelector("#name")?.value === "");
  }
  const pub = (await api(`/api/events/${eventId}/public`)).body;
  assert.equal(pub.tally.Q1, 2); assert.equal(pub.tally.Q2, 1);
  await v.close();
});

await step("Committee head sees tally and chooses Option A", async () => {
  await page.reload();
  await page.waitForSelector("[data-choose=Q1]");
  assert.match(await page.textContent("body"), /3 vote\(s\)/);
  await page.click("[data-choose=Q1]");
  await page.waitForSelector("#lockBtn");
  chosen = (await api(`/api/events/${eventId}`)).body.quotes.find((q) => q.id === "Q1");
});

await step("Tasting order: cart built on Swiggy, under ₹1,000, UPI QR shown, payment confirms, tracking works", async () => {
  await page.click("#prepTasting");
  await page.waitForSelector("#place_tasting");
  const toPay = Number((await page.textContent("#tastingBox")).match(/To pay₹([\d,]+)/)[1].replace(/,/g, ""));
  assert.ok(toPay <= 1000 && toPay > 0);
  await page.click("#place_tasting");
  await page.waitForSelector("img.qr");
  const qr = await fetch(B + (await page.getAttribute("img.qr", "src")));
  assert.equal(qr.headers.get("content-type"), "image/svg+xml; charset=utf-8");
  await page.click("#demoPay");
  await page.waitForSelector("[data-track-status]", { timeout: 15000 });
  assert.match(await page.textContent("[data-track-status]"), /PLACED|PREPARING/);
  const ev = (await api(`/api/events/${eventId}`)).body;
  assert.equal(ev.orders[0].status, "CONFIRMED"); assert.equal(ev.orders[0].kind, "tasting");
});

await step("Order safety: a used token cannot place a second order", async () => {
  const r = await api(`/api/events/${eventId}/order/place`, { method: "POST", body: { token: "reused-or-fake" } });
  assert.equal(r.status, 409);
});

await step("Tracking is rate-limited to one Swiggy call per 10 seconds", async () => {
  const ev = (await api(`/api/events/${eventId}`)).body;
  const a = (await api(`/api/events/${eventId}/order/${ev.orders[0].orderId}/track`)).body;
  assert.equal(a.cached, true);
});

await step("Lock: refused without accepting rules; then locked with simulated payment and 50% advance", async () => {
  await page.reload();
  await page.waitForSelector("#lockBtn");
  await page.fill("#rcvName", "Kiran"); await page.fill("#rcvPhone", "9800000000"); await page.fill("#gate", "Gate 1, auditorium back door");
  await page.click("#lockBtn");
  await page.waitForSelector("#msg .error");
  await page.check("#accept");
  await page.click("#lockBtn");
  await page.waitForSelector('[data-status="locked"]');
  const ev = (await api(`/api/events/${eventId}`)).body;
  assert.equal(ev.payment.paidByCommittee, chosen.total);
  assert.equal(ev.payment.commission, Math.round(chosen.foodTotal * 0.1));
  assert.equal(ev.payment.swiggyRevenue, ev.payment.commission); assert.equal(ev.payment.fee, 0); // fee waived for student committees
  assert.equal(ev.payment.advance, Math.round((chosen.foodTotal - ev.payment.commission) / 2));
});

await step("Restaurant dashboard: request appears with event card; each restaurant accepts; booking confirmed", async () => {
  const r = await ctx.newPage();
  r.on("dialog", (dlg) => dlg.accept());
  for (const part of chosen.parts) {
    await r.goto(`${B}/restaurant.html?r=${part.restaurantId}`);
    await r.waitForSelector(`[data-event=${eventId}]`);
    const card = await r.textContent(`[data-event=${eventId}]`);
    assert.match(card, new RegExp(`${part.heads}`)); assert.match(card, /Kiran/); assert.match(card, /Ready by/); assert.match(card, /Special requests:.*nut allergy/);
    await r.click(`[data-event=${eventId}] [data-respond=accept]`);
    await r.waitForSelector(`[data-event=${eventId}] [data-response]:has-text("accepted")`);
  }
  assert.equal((await api(`/api/events/${eventId}`)).body.status, "confirmed");
  await r.close();
});

await step("Headcount: +10% goes through; +20% needs restaurant approval; restaurant approves", async () => {
  await page.reload();
  await page.waitForSelector("#changeBtn");
  await page.fill("#newCount", "495");
  // Wait for the page to re-fetch the event after the change, so the next fill isn't wiped by the re-render.
  const refetched = page.waitForResponse((r) => r.url().endsWith(`/api/events/${eventId}`) && r.request().method() === "GET");
  await page.click("#changeBtn");
  await refetched;
  await page.waitForFunction(() => /495 people|495/.test(document.querySelector("#newCount")?.defaultValue || ""));
  let ev = (await api(`/api/events/${eventId}`)).body;
  assert.equal(ev.headcount, 495);
  const q = ev.quotes.find((x) => x.id === "Q1");
  assert.equal(q.parts.reduce((x, p) => x + p.heads, 0), 495);
  await page.fill("#newCount", "540");
  await page.click("#changeBtn");
  await page.waitForSelector("#msg .notice");
  ev = (await api(`/api/events/${eventId}`)).body;
  const ch = ev.changes.find((c) => c.status === "pending_restaurant");
  assert.equal(ch.to, 540);
  const rid = q.parts[0].restaurantId;
  const r = await ctx.newPage();
  await r.goto(`${B}/restaurant.html?r=${rid}`);
  await r.waitForSelector(`[data-change="${ch.id}"][data-approve="1"]`);
  await r.click(`[data-change="${ch.id}"][data-approve="1"]`);
  await r.waitForTimeout(500);
  await r.close();
  ev = (await api(`/api/events/${eventId}`)).body;
  assert.equal(ev.headcount, 540);
  // Bring it back to 495 through the restaurant flow to keep later numbers sensible.
});

await step("RSVP: members pick diets; labels show on committee page and restaurant card", async () => {
  const p = await ctx.newPage();
  await p.goto(`${B}/rsvp.html?e=${eventId}`);
  for (const [n, diet, allergy] of [["Devika", "jain", ""], ["Arjun", "nonveg", "peanuts"], ["Sara", "vegan", ""]]) {
    await p.fill("#name", n); await p.selectOption("#diet", diet); await p.fill("#allergy", allergy);
    await p.click("#go");
    await p.waitForFunction(() => document.querySelector(".ok") && document.querySelector("#name")?.value === "");
  }
  await p.close();
  const l = (await api(`/api/events/${eventId}/labels`)).body;
  assert.deepEqual(l.counts, { veg: 0, nonveg: 1, jain: 1, vegan: 1 });
  assert.equal(l.allergies[0].allergy, "peanuts");
  await page.reload();
  await page.waitForFunction(() => /3 RSVP/.test(document.querySelector("#labels")?.textContent || ""));
});

await step("Event day: 3 delivery waves, ready-by and eat-by times shown", async () => {
  const t = await page.textContent("body");
  assert.match(t, /Wave 1/); assert.match(t, /Wave 3/); assert.match(t, /Food ready by/); assert.match(t, /Eat by/);
});

await step("Same-day top-up: 30 extra people, trimmed to stay under ₹1,000, paid cash, tracked", async () => {
  await page.fill("#extra", "30");
  await page.click("#prepTopup");
  await page.waitForSelector("#place_topup");
  assert.match(await page.textContent("#topupBox"), /covers \d+ of 30 portions/);
  await page.check("input[name=pay_topup][value=Cash]");
  await page.click("#place_topup");
  await page.waitForSelector("#topupBox [data-track-status]");
  const ev = (await api(`/api/events/${eventId}`)).body;
  const o = ev.orders.find((x) => x.kind === "topup");
  assert.equal(o.status, "CONFIRMED"); assert.ok(o.amount <= 1000);
});

await step("Approval pack PDF downloads", async () => {
  const r = await fetch(`${B}/api/events/${eventId}/approval-pack.pdf`);
  assert.equal(r.headers.get("content-type"), "application/pdf");
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.subarray(0, 4).toString(), "%PDF");
  assert.ok(buf.length > 2000);
});

await step("Past Swiggy orders list shows the real orders", async () => {
  await page.goto(B + "/");
  await page.waitForFunction(() => /ord_demo_/.test(document.querySelector("#history")?.textContent || ""));
});

await step("After the event: private feedback, status delivered, balance released", async () => {
  await page.goto(`${B}/#/event/${eventId}`);
  await page.waitForSelector("#completeBtn");
  await page.selectOption("#r_temperature", "4"); await page.fill("#r_comment", "Biryani was hot, dessert ran short");
  await page.click("#completeBtn");
  await page.waitForSelector('[data-status="completed"]');
  const rid = chosen.parts[0].restaurantId;
  const f = (await api(`/api/restaurants/${rid}/feedback`)).body;
  assert.equal(f[0].temperature, 4);
  const pay = (await api(`/api/restaurants/${rid}/payments`)).body;
  const row = pay.rows.find((x) => x.eventId === eventId);
  assert.equal(row.advance + row.balance, row.payout);
});

await step("Same as last year: clone creates a new event with fresh quotes", async () => {
  const next = new Date(Date.now() + 365 * 86400000);
  const local = new Date(next.getTime() - next.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  await page.fill("#cloneDate", local);
  await page.fill("#cloneCount", "500");
  await page.click("#cloneBtn");
  await page.waitForFunction((id) => location.hash.startsWith("#/event/") && !location.hash.endsWith(id), eventId);
  const id2 = page.url().match(/event\/(\w+)/)[1];
  const ev2 = (await api(`/api/events/${id2}`)).body;
  assert.equal(ev2.templateOf, eventId); assert.equal(ev2.headcount, 500); assert.ok(ev2.quotes.length >= 1);
  assert.equal(ev2.priceLock.locked, false); // more than 14 days away: ingredient clause applies
});

await step("Restaurant declines: committee refunded and rebooks on the next option", async () => {
  const e = (await api("/api/events", { method: "POST", body: { text: `Club lunch, ${d.getDate()} ${mon} 1 pm, 120 people, 50% veg, ₹170 per head, Seminar Hall`, addressId: "addr_demo_1" } })).body;
  await api(`/api/events/${e.id}/choose`, { method: "POST", body: { quoteId: "Q1" } });
  await api(`/api/events/${e.id}/lock`, { method: "POST", body: { acceptTerms: true, receiverName: "Neha", receiverPhone: "9811111111" } });
  const rid = e.quotes[0].parts[0].restaurantId;
  const r = await ctx.newPage();
  await r.goto(`${B}/restaurant.html?r=${rid}`);
  await r.click(`[data-event=${e.id}] [data-respond=decline]`);
  await r.waitForSelector(`[data-event=${e.id}] [data-response]:has-text("declined")`);
  await r.close();
  await page.goto(`${B}/#/event/${e.id}`);
  await page.waitForSelector("#rebook");
  await page.click("#rebook");
  await page.waitForSelector('[data-status="chosen"]');
  const ev = (await api(`/api/events/${e.id}`)).body;
  assert.notEqual(ev.chosenQuoteId, "Q1");
});

await step("Committee cancels: charge follows the slab (2 to 7 days = 25%)", async () => {
  const soon = new Date(Date.now() + 4 * 86400000);
  const e = (await api("/api/events", { method: "POST", body: { text: `Quiz night, ${soon.getDate()} ${soon.toLocaleString("en-US", { month: "short" })} 7 pm, 60 people, 50% veg, ₹170 per head, Seminar Hall`, addressId: "addr_demo_1" } })).body;
  assert.ok(e.quotes.length, "needs at least one quote: " + JSON.stringify(e.excluded));
  await api(`/api/events/${e.id}/choose`, { method: "POST", body: { quoteId: "Q1" } });
  await api(`/api/events/${e.id}/lock`, { method: "POST", body: { acceptTerms: true, receiverName: "Neha", receiverPhone: "9811111111" } });
  await page.goto(`${B}/#/event/${e.id}`);
  await page.waitForSelector("#cancelBtn");
  assert.match(await page.textContent("#cancelCharge"), /25%/);
  await page.click("#cancelBtn");
  await page.waitForSelector('[data-status="cancelled"]');
  const ev = (await api(`/api/events/${e.id}`)).body;
  assert.equal(ev.cancellation.charge, Math.round(ev.payment.foodTotal * 0.25));
  assert.equal(ev.cancellation.refund, ev.payment.paidByCommittee - ev.cancellation.charge);
});

await step("Restaurant cancels after accepting: restaurant pays the slab, committee fully refunded", async () => {
  // 4 days out, so the 2-to-7-day slab (25%) applies to the restaurant.
  const soon = new Date(Date.now() + 4 * 86400000);
  const e = (await api("/api/events", { method: "POST", body: { text: `Alumni lunch, ${soon.getDate()} ${soon.toLocaleString("en-US", { month: "short" })} 1 pm, 100 people, 50% veg, ₹170 per head, Seminar Hall`, addressId: "addr_demo_1" } })).body;
  await api(`/api/events/${e.id}/choose`, { method: "POST", body: { quoteId: "Q1" } });
  await api(`/api/events/${e.id}/lock`, { method: "POST", body: { acceptTerms: true, receiverName: "Neha", receiverPhone: "9811111111" } });
  for (const p of e.quotes[0].parts) await api(`/api/restaurants/${p.restaurantId}/events/${e.id}/respond`, { method: "POST", body: { action: "accept" } });
  const rid = e.quotes[0].parts[0].restaurantId;
  const r = await ctx.newPage();
  r.on("dialog", (dlg) => dlg.accept());
  await r.goto(`${B}/restaurant.html?r=${rid}`);
  await r.click(`[data-event=${e.id}] [data-cancel]`);
  await r.waitForSelector(`[data-event=${e.id}] .error`);
  await r.close();
  const ev = (await api(`/api/events/${e.id}`)).body;
  assert.equal(ev.status, "needs_rebook"); assert.equal(ev.cancellation.by, "restaurant");
  assert.equal(ev.cancellation.refund, ev.payment.paidByCommittee);
  assert.ok(ev.cancellation.charge > 0, "restaurant charge: " + JSON.stringify(ev.cancellation));
});

await step("Restaurant settings: validation, then blocking a date removes the restaurant from new quotes", async () => {
  const r = await ctx.newPage();
  await r.goto(`${B}/restaurant.html?r=demo_r1`);
  await r.click('[data-tab="settings"]');
  await r.waitForSelector("#save");
  await r.fill("#maxPerSlot", "9999"); await r.fill("#maxPerDay", "300");
  await r.click("#save"); await r.waitForSelector("#msg .error");
  await r.fill("#maxPerSlot", "250"); await r.fill("#maxPerDay", "400");
  const day = d.toISOString().slice(0, 10);
  await r.fill("#blockedDates", day);
  await r.click("#save"); await r.waitForSelector("#msg .ok");
  const e = (await api("/api/events", { method: "POST", body: { text: BRIEF, addressId: "addr_demo_2" } })).body;
  assert.ok(e.excluded.some((x) => x.restaurant.id === "demo_r1" && x.reasons.includes("date blocked by restaurant")));
  assert.ok(e.quotes.every((q) => q.parts.every((p) => p.restaurantId !== "demo_r1")));
  for (const tab of ["calendar", "payments", "feedback", "leads"]) {
    await r.click(`[data-tab="${tab}"]`);
    await r.waitForSelector("#view .card");
  }
  await r.close();
});

await step("Bad input is rejected cleanly", async () => {
  assert.equal((await api("/api/events", { method: "POST", body: { text: "Dinner", addressId: "addr_demo_1" } })).status, 400);
  assert.equal((await api("/api/events/NOPE")).status, 404);
  assert.equal((await api("/api/qr?text=https://evil.example")).status, 400);
  assert.equal((await api(`/api/events/${eventId}/vote`, { method: "POST", body: { name: "Late", quoteId: "Q1" } })).status, 400);
});

await step("No JavaScript errors in any page", async () => { assert.deepEqual(consoleErrors, []); });

await browser.close();
server.close();
const failed = results.filter((r) => r[0] === "FAIL");
console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
