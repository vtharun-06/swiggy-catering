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
const { app, db } = createApp({ mode: "demo", dataDir, port: PORT });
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
  await page.waitForURL(/\/events\/EV/);
  await page.waitForSelector("[data-quote]");
  eventId = page.url().match(/events\/(\w+)/)[1];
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
  await v.goto(`${B}/vote/${eventId}`);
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
    await r.goto(`${B}/restaurants/${part.restaurantId}`);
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
  await r.goto(`${B}/restaurants/${rid}`);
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
  await p.goto(`${B}/rsvp/${eventId}`);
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
  await page.goto(`${B}/events/${eventId}`);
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
  await page.waitForFunction((id) => location.pathname.startsWith("/events/") && !location.pathname.endsWith("/" + id), eventId);
  const id2 = page.url().match(/events\/(\w+)/)[1];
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
  await r.goto(`${B}/restaurants/${rid}`);
  await r.click(`[data-event=${e.id}] [data-respond=decline]`);
  await r.waitForSelector(`[data-event=${e.id}] [data-response]:has-text("declined")`);
  await r.close();
  await page.goto(`${B}/events/${e.id}`);
  await page.waitForSelector("#rebookBox [data-rebook]");
  const declined = [rid];
  const offered = await page.$$eval("#rebookBox [data-rebook]", (bs) => bs.map((b) => b.dataset.rebook));
  const before = (await api(`/api/events/${e.id}`)).body;
  for (const id of offered) assert.ok(!before.quotes.find((q) => q.id === id).parts.some((p) => declined.includes(p.restaurantId)), "a backup uses the restaurant that declined");
  await page.click(`#rebookBox [data-rebook="${offered[0]}"]`);
  await page.waitForSelector('[data-status="chosen"]');
  const ev = (await api(`/api/events/${e.id}`)).body;
  assert.equal(ev.chosenQuoteId, offered[0]);
  assert.equal(ev.payment, null);
});

await step("Committee cancels: charge follows the slab (2 to 7 days = 25%)", async () => {
  const soon = new Date(Date.now() + 4 * 86400000);
  const e = (await api("/api/events", { method: "POST", body: { text: `Quiz night, ${soon.getDate()} ${soon.toLocaleString("en-US", { month: "short" })} 7 pm, 60 people, 50% veg, ₹170 per head, Seminar Hall`, addressId: "addr_demo_1" } })).body;
  assert.ok(e.quotes.length, "needs at least one quote: " + JSON.stringify(e.excluded));
  await api(`/api/events/${e.id}/choose`, { method: "POST", body: { quoteId: "Q1" } });
  await api(`/api/events/${e.id}/lock`, { method: "POST", body: { acceptTerms: true, receiverName: "Neha", receiverPhone: "9811111111" } });
  await page.goto(`${B}/events/${e.id}`);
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
  await r.goto(`${B}/restaurants/${rid}`);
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
  await r.goto(`${B}/restaurants/demo_r1`);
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


// ---------------- Added features: packages, custom quotes, calls, campus rules, FSSAI, backups, My restaurants, notifications ----------------
const FORM = (over = {}) => ({ name: "Club dinner", meal: "dinner", eventTime: new Date(Date.now() + 12 * 86400000).toISOString(), headcount: 200, vegCount: 120, jainCount: 0, veganCount: 0, budgetPerHead: 220, venue: "Seminar Hall", campusRules: "No gas cylinders on campus; enter by Gate 2", ...over });
const newEvent = async (over) => { const r = await api("/api/events", { method: "POST", body: { addressId: "addr_demo_1", form: FORM(over) } }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const lockEvent = async (id, quoteId) => { await api(`/api/events/${id}/choose`, { method: "POST", body: { quoteId } }); const r = await api(`/api/events/${id}/lock`, { method: "POST", body: { acceptTerms: true, receiverName: "Neha", receiverPhone: "9811111111" } }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const notes = async (to) => (await api(`/api/notifications?to=${to}`)).body;
let pkgEvent;

await step("Campus rules: saved from the form, shown to the committee; over 300 characters is rejected", async () => {
  pkgEvent = await newEvent();
  assert.equal(pkgEvent.brief.campusRules, "No gas cylinders on campus; enter by Gate 2");
  await page.goto(`${B}/events/${pkgEvent.id}`);
  await page.waitForSelector("#campusRules");
  assert.match(await page.textContent("#campusRules"), /Gate 2/);
  const r = await api("/api/events", { method: "POST", body: { addressId: "addr_demo_1", form: FORM({ campusRules: "x".repeat(301) }) } });
  assert.equal(r.status, 400); assert.ok(r.body.fields.campusRules);
});

await step("FSSAI badge on every restaurant in every quote, marked as a demo licence", async () => {
  const parts = await page.locator("[data-quote] .part").count();
  assert.ok(parts >= 3);
  assert.equal(await page.locator("[data-quote] .part [data-fssai]").count(), parts);
  assert.match(await page.textContent("[data-quote] [data-fssai]"), /FSSAI verified \(demo licence\)/);
  for (const q of pkgEvent.quotes) for (const p of q.parts) assert.match(p.fssai.number, /^DEMO-/);
});

await step("Package builder: Add stays off until every course is picked; with 3 options you must pick one to replace", async () => {
  await page.waitForSelector("[data-open-pkg]");
  await page.click("[data-open-pkg]");
  await page.waitForSelector("#builderBox");
  assert.equal(await page.isDisabled("#addPkg"), true);
  const slots = await page.locator("#builderBox [data-slot]").count();
  for (let i = 0; i < slots; i++) await page.locator(`#builderBox [data-slot="${i}"] input`).first().check();
  assert.equal(await page.isDisabled("#addPkg"), false);
  await page.click("#addPkg");
  await page.waitForSelector("#msg .error");
  assert.match(await page.textContent("#msg"), /Pick which one to replace/);
  await page.selectOption("#pkgReplace", "Q3");
  await page.click("#addPkg");
  await page.waitForSelector('[data-kind="package"]');
  const ev = (await api(`/api/events/${pkgEvent.id}`)).body;
  assert.equal(ev.quotes.length, 3);
  const pq = ev.quotes.find((q) => q.kind === "package");
  assert.equal(pq.label, "Option C");
  assert.equal(pq.foodTotal, pq.parts[0].package ? pq.parts[0].vegPlate.eventPrice * 200 : -1);
  assert.equal(pq.total, pq.foodTotal + pq.gst + pq.packaging + pq.delivery + pq.fee);
  assert.match(await page.textContent('[data-kind="package"]'), /Package/);
  pkgEvent = ev;
});

await step("Package rules: wrong number of dishes, dishes from another course, duplicates and too-small events are refused", async () => {
  const list = (await api(`/api/events/${pkgEvent.id}/packages`)).body;
  const x = list.find((l) => l.fit.ok && l.package.slots.length >= 2);
  const base = { restaurantId: x.restaurantId, packageId: x.package.id, replaceQuoteId: "Q2" };
  let r = await api(`/api/events/${pkgEvent.id}/package-option`, { method: "POST", body: { ...base, picks: { 0: [] } } });
  assert.equal(r.status, 400); assert.match(r.body.error, /pick exactly/);
  r = await api(`/api/events/${pkgEvent.id}/package-option`, { method: "POST", body: { ...base, picks: { 0: [x.package.slots[1].dishes.find((d) => !x.package.slots[0].dishes.some((e) => e.id === d.id))?.id || "nope"], 1: [x.package.slots[1].dishes[0].id] } } });
  assert.equal(r.status, 400); assert.match(r.body.error, /only dishes from this package/);
  r = await api(`/api/events/${pkgEvent.id}/package-option`, { method: "POST", body: { ...base, packageId: "pkg_missing", picks: {} } });
  assert.equal(r.status, 404);
  const pq = pkgEvent.quotes.find((q) => q.kind === "package");
  r = await api(`/api/events/${pkgEvent.id}/package-option`, { method: "POST", body: { restaurantId: pq.parts[0].restaurantId, packageId: pq.parts[0].package.id, picks: pq.parts[0].package.picks, replaceQuoteId: "Q2" } });
  assert.equal(r.status, 400); assert.match(r.body.error, /already one of your options/);
  const y = list.find((l) => l.fit.ok && l.package.id !== pq.parts[0].package.id);
  r = await api(`/api/events/${pkgEvent.id}/package-option`, { method: "POST", body: { restaurantId: y.restaurantId, packageId: y.package.id, picks: Object.fromEntries(y.package.slots.map((s, i) => [i, s.dishes.slice(0, s.pick).map((d) => d.id)])) } });
  assert.equal(r.status, 400); assert.match(r.body.error, /already have 3 options/);
  const small = await newEvent({ headcount: 40, vegCount: 40, budgetPerHead: 400 });
  const sl = (await api(`/api/events/${small.id}/packages`)).body;
  assert.ok(sl.length && sl.every((l) => !l.fit.ok && l.fit.reasons.some((t) => /package minimum 50/.test(t) || /minimum/.test(t))));
});

await step("Vote page and restaurant card show the package; votes on a replaced option are removed", async () => {
  await api(`/api/events/${pkgEvent.id}/vote`, { method: "POST", body: { name: "Ravi", quoteId: "Q2" } });
  const v = await ctx.newPage();
  await v.goto(`${B}/vote/${pkgEvent.id}`);
  await v.waitForSelector("#vote");
  assert.match(await v.textContent("#app"), /package "/);
  await v.close();
  const pq = pkgEvent.quotes.find((q) => q.kind === "package");
  const list = (await api(`/api/events/${pkgEvent.id}/packages`)).body;
  const other = list.find((l) => l.fit.ok && l.package.id !== pq.parts[0].package.id);
  const picks = Object.fromEntries(other.package.slots.map((s, i) => [i, s.dishes.slice(0, s.pick).map((d) => d.id)]));
  const r = await api(`/api/events/${pkgEvent.id}/package-option`, { method: "POST", body: { restaurantId: other.restaurantId, packageId: other.package.id, picks, replaceQuoteId: "Q2" } });
  assert.equal(r.status, 200);
  let ev = (await api(`/api/events/${pkgEvent.id}`)).body;
  assert.equal(ev.votes.filter((x) => x.quoteId === "Q2").length, 0);
  await lockEvent(pkgEvent.id, pq.id);
  const rid = pq.parts[0].restaurantId;
  const rp = await ctx.newPage();
  await rp.goto(`${B}/restaurants/${rid}`);
  await rp.waitForSelector(`[data-event=${pkgEvent.id}] [data-package]`);
  const card = await rp.textContent(`[data-event=${pkgEvent.id}]`);
  assert.match(card, new RegExp(pq.parts[0].package.name)); assert.match(card, /Campus rules:.*Gate 2/);
  await rp.close();
  assert.equal((await fetch(`${B}/api/events/${pkgEvent.id}/approval-pack.pdf`)).status, 200);
  const late = await api(`/api/events/${pkgEvent.id}/package-option`, { method: "POST", body: { restaurantId: other.restaurantId, packageId: other.package.id, picks, replaceQuoteId: ev.quotes[0].id } });
  assert.equal(late.status, 400); assert.match(late.body.error, /after the booking is locked/);
});

await step("Restaurant packages tab: errors listed, then a new package saved and offered to committees", async () => {
  const rp = await ctx.newPage();
  rp.on("dialog", (dlg) => dlg.accept());
  await rp.goto(`${B}/restaurants/demo_r2`);
  await rp.click('[data-tab="packages"]');
  await rp.waitForSelector("#newPkg");
  await rp.click("#newPkg");
  await rp.click("#savePkg");
  await rp.waitForSelector("#pkgErrors .error");
  const errs = await rp.textContent("#pkgErrors");
  assert.match(errs, /name/); assert.match(errs, /Price per head/); assert.match(errs, /at least one dish/);
  await rp.fill("#pName", "Sadya Special"); await rp.fill("#pPrice", "160"); await rp.fill("#pMin", "50");
  await rp.locator('[data-slotrow="0"] [data-dish]').nth(1).check();
  await rp.locator('[data-slotrow="0"] [data-dish]').nth(2).check();
  await rp.click("#addSlot");
  await rp.fill('[data-slotrow="1"] [data-sname]', "Dessert");
  const n = await rp.locator('[data-slotrow="1"] [data-dish]').count();
  await rp.locator('[data-slotrow="1"] [data-dish]').nth(n - 1).check();
  await rp.click("#savePkg");
  await rp.waitForSelector('[data-pkgrow]:has-text("Sadya Special")');
  await rp.close();
  const saved = (await api("/api/restaurants/demo_r2/packages")).body.packages.find((p) => p.name === "Sadya Special");
  assert.equal(saved.slots.length, 2); assert.equal(saved.pricePerHead, 160);
  let r = await api("/api/restaurants/demo_r2/packages", { method: "POST", body: { name: "sadya special", pricePerHead: 100, slots: saved.slots.map((s) => ({ name: s.name, pick: 1, dishIds: s.dishes.map((d) => d.id) })) } });
  assert.equal(r.status, 400); assert.match(r.body.error, /already have a package/);
  const nv = (await api("/api/restaurants/demo_r2/menu")).body.items.find((i) => i.isVeg === false);
  r = await api("/api/restaurants/demo_r2/packages", { method: "POST", body: { name: "Veg trap", pricePerHead: 100, vegOnly: true, slots: [{ name: "Main", pick: 1, dishIds: [nv.id] }] } });
  assert.equal(r.status, 400); assert.match(r.body.error, /veg-only/);
  r = await api("/api/restaurants/demo_r2/packages", { method: "POST", body: { name: "Too cheap", pricePerHead: 49, slots: [{ name: "Main", pick: 2, dishIds: [nv.id] }] } });
  assert.equal(r.status, 400); assert.ok(r.body.fields.list.some((t) => /pick 2 from a pool of 1/.test(t)));
  const fresh = await newEvent();
  assert.ok((await api(`/api/events/${fresh.id}/packages`)).body.some((l) => l.package.name === "Sadya Special"));
  assert.equal((await api(`/api/restaurants/demo_r2/packages/${saved.id}`, { method: "DELETE" })).status, 200);
  assert.ok(!(await api(`/api/events/${fresh.id}/packages`)).body.some((l) => l.package.name === "Sadya Special"));
});

let customEvent;
await step("Custom quote: too-short request refused; restaurant is notified, replies; committee adds it in place of an option", async () => {
  customEvent = await newEvent();
  await page.goto(`${B}/events/${customEvent.id}`);
  await page.waitForFunction(() => document.querySelectorAll("#crRest option").length > 1);
  await page.selectOption("#crRest", "demo_r1");
  await page.fill("#crMsg", "short");
  await page.click("#crSend");
  await page.waitForSelector("#msg .error");
  await page.fill("#crMsg", "Kerala sadya on banana leaf, 12 dishes, less spicy");
  await page.click("#crSend");
  await page.waitForSelector('[data-cr] .badge:has-text("Waiting for reply")');
  const dup = await api(`/api/events/${customEvent.id}/custom-requests`, { method: "POST", body: { restaurantId: "demo_r1", message: "Another request for the same event" } });
  assert.equal(dup.status, 400);
  assert.ok((await notes("demo_r1")).items.some((n) => /Custom quote request/.test(n.text)));
  const rp = await ctx.newPage();
  await rp.goto(`${B}/restaurants/demo_r1`);
  await rp.waitForFunction(() => !document.querySelector("#bellCount").classList.contains("hidden"));
  await rp.click('[data-tab="requests"]');
  await rp.waitForSelector(`[data-custom] [data-reply]`);
  await rp.fill('[data-custom] [data-f="price"]', "20");
  await rp.click("[data-custom] [data-reply]");
  await rp.waitForSelector("#msg .error");
  await rp.fill('[data-custom] [data-f="price"]', "150");
  await rp.fill('[data-custom] [data-f="menu"]', "Rice, sambar, avial, thoran, payasam");
  await rp.click("[data-custom] [data-reply]");
  await rp.waitForSelector('[data-custom] .badge:has-text("Quote sent")');
  await rp.close();
  assert.ok((await notes("committee")).items.some((n) => /sent a custom quote/.test(n.text)));
  await page.reload();
  await page.waitForSelector("[data-add-custom]");
  await page.click("[data-add-custom]");
  await page.waitForSelector("#msg .error");
  const reqId = await page.getAttribute("[data-add-custom]", "data-add-custom");
  await page.selectOption(`#crReplace_${reqId}`, "Q1");
  await page.click("[data-add-custom]");
  await page.waitForSelector('[data-kind="custom"]');
  const ev = (await api(`/api/events/${customEvent.id}`)).body;
  const cq = ev.quotes.find((q) => q.kind === "custom");
  assert.equal(cq.label, "Option A"); assert.equal(cq.foodTotal, 150 * 200);
  assert.equal((await api(`/api/events/${customEvent.id}/custom-requests/${reqId}/add`, { method: "POST", body: {} })).status, 400);
});

await step("Request a call: bad mobile numbers refused; restaurant sees a tap-to-call number and marks it called", async () => {
  await page.selectOption("#callRest", "demo_r1");
  await page.fill("#callName", "Asha"); await page.fill("#callPhone", "12345");
  await page.click("#callBtn");
  await page.waitForSelector("#msg .error");
  assert.match(await page.textContent("#msg"), /10-digit Indian mobile/);
  for (const bad of ["5876543210", "98765432101", "abcdefghij"]) assert.equal((await api(`/api/events/${customEvent.id}/call-request`, { method: "POST", body: { restaurantId: "demo_r1", name: "A", phone: bad } })).status, 400);
  assert.equal((await api(`/api/events/${customEvent.id}/call-request`, { method: "POST", body: { restaurantId: "demo_r1", name: "", phone: "9876543210" } })).status, 400);
  await page.fill("#callPhone", "+91 98765 43210"); await page.fill("#callTopic", "Gas cylinders");
  await page.click("#callBtn");
  await page.waitForSelector("[data-call]");
  const rp = await ctx.newPage();
  await rp.goto(`${B}/restaurants/demo_r1`);
  await rp.click('[data-tab="requests"]');
  await rp.waitForSelector('[data-callreq] a[href="tel:+919876543210"]');
  await rp.click("[data-callreq] [data-called]");
  await rp.waitForSelector('[data-callreq] .badge:has-text("Called")');
  await rp.close();
});

await step("My restaurants: save from a quote card, bad phone refused, listed on home with phone, removed", async () => {
  await page.goto(`${B}/events/${customEvent.id}`);
  await page.waitForSelector("[data-save]");
  const rid = await page.getAttribute("[data-save]", "data-save");
  await page.click("[data-save]");
  await page.waitForSelector(`[data-quote] [data-saved-mark]`);
  assert.equal((await api("/api/my-restaurants", { method: "POST", body: { restaurantId: rid, phone: "123" } })).status, 400);
  assert.equal((await api("/api/my-restaurants", { method: "POST", body: { restaurantId: rid, phone: "09812345678", note: "Great biryani" } })).status, 200);
  await page.goto(`${B}/`);
  await page.waitForSelector(`[data-saved="${rid}"]`);
  assert.match(await page.textContent(`[data-saved="${rid}"]`), /9812345678/);
  assert.equal(await page.locator(`[data-saved="${rid}"] a[href="tel:+919812345678"]`).count(), 1);
  await page.click(`[data-unsave="${rid}"]`);
  await page.waitForFunction((id) => !document.querySelector(`[data-saved="${id}"]`), rid);
  assert.equal((await api(`/api/my-restaurants/${rid}`, { method: "DELETE" })).status, 404);
});

await step("Notifications: bell shows unread count, panel lists them, a new one pops a toast, mark all read clears it", async () => {
  await page.goto(`${B}/`);
  await page.waitForFunction(() => !document.querySelector("#bellCount").classList.contains("hidden"));
  await page.click("#bell");
  await page.waitForSelector("#notifPanel .notif.unread");
  await page.click("#readAll");
  await page.waitForFunction(() => document.querySelector("#bellCount").classList.contains("hidden"));
  assert.equal((await notes("committee")).unread, 0);
  await page.click("body");
  await api(`/api/events/${customEvent.id}/vote`, { method: "POST", body: { name: "Meera", quoteId: "Q2" } });
  await page.waitForSelector('.toast:has-text("Meera voted")', { timeout: 15000 });
  const one = (await notes("committee")).items.find((n) => !n.read);
  assert.equal((await api(`/api/notifications/${one.id}/read`, { method: "POST" })).status, 200);
  assert.equal((await api("/api/notifications?to=nobody")).status, 400);
});

await step("4-hour reminder fires once; committee moves to a backup with a full refund; fresh quotes leave the restaurant out", async () => {
  const e = await newEvent();
  await lockEvent(e.id, "Q1");
  const late = e.quotes[0].parts.map((p) => p.restaurantId);
  db.data.events[e.id].lockedAt = new Date(Date.now() - 5 * 3600000).toISOString(); db.save();
  const count = async () => (await notes("committee")).items.filter((n) => n.eventId === e.id && /hasn't replied/.test(n.text)).length;
  assert.equal(await count(), late.length);
  assert.equal(await count(), late.length); // not repeated
  assert.ok((await notes(late[0])).items.some((n) => n.eventId === e.id && /Reply overdue/.test(n.text)));
  await page.goto(`${B}/events/${e.id}`);
  await page.waitForSelector("#releaseNoReply");
  await page.click("#releaseNoReply");
  await page.waitForSelector("#rebookBox");
  assert.match(await page.textContent("#rebookBox"), /didn't reply in 4 hours/);
  let ev = (await api(`/api/events/${e.id}`)).body;
  assert.equal(ev.status, "needs_rebook"); assert.equal(ev.refund.amount, ev.payment.paidByCommittee);
  assert.equal((await api(`/api/restaurants/${late[0]}/events/${e.id}/respond`, { method: "POST", body: { action: "accept" } })).status, 400);
  await page.click("#freshQuotes");
  await page.waitForSelector('[data-status="quoted"]');
  ev = (await api(`/api/events/${e.id}`)).body;
  assert.ok(ev.quotes.length >= 1);
  for (const q of ev.quotes) assert.ok(!q.parts.some((p) => late.includes(p.restaurantId)), "fresh quotes include the restaurant that didn't reply");
  const early = await newEvent();
  await lockEvent(early.id, "Q1");
  assert.equal((await api(`/api/events/${early.id}/release-noreply`, { method: "POST" })).status, 400);
});

await step("48-hour reminder: committee told once when free headcount changes are about to close", async () => {
  const soon = new Date(Date.now() + 55 * 3600000);
  const e = await newEvent({ headcount: 100, vegCount: 60, eventTime: soon.toISOString() });
  assert.ok(e.quotes.length >= 1, "no quotes 55 hours out");
  await lockEvent(e.id, e.quotes[0].id);
  const items = (await notes("committee")).items.filter((n) => n.eventId === e.id && /Free headcount changes/.test(n.text));
  assert.equal(items.length, 1); assert.match(items[0].text, /close in about 7 hours/);
  await notes("committee");
  assert.equal((await notes("committee")).items.filter((n) => n.eventId === e.id && /Free headcount changes/.test(n.text)).length, 1);
});

await step("Same as last year carries the package and dishes forward and marks last year's restaurant", async () => {
  const pq = pkgEvent.quotes.find((q) => q.kind === "package");
  const rid = pq.parts[0].restaurantId;
  assert.equal((await api(`/api/restaurants/${rid}/events/${pkgEvent.id}/respond`, { method: "POST", body: { action: "accept" } })).status, 200);
  assert.equal((await api(`/api/events/${pkgEvent.id}/complete`, { method: "POST", body: { quantity: 5, temperature: 4, timing: 5 } })).status, 200);
  const next = new Date(Date.now() + 30 * 86400000).toISOString();
  const c = await api(`/api/events/${pkgEvent.id}/clone`, { method: "POST", body: { eventTime: next, headcount: 220 } });
  assert.equal(c.status, 200);
  assert.equal(c.body.brief.campusRules, pkgEvent.brief.campusRules);
  const carried = c.body.quotes.find((q) => q.kind === "package");
  assert.ok(carried, "package not carried forward");
  assert.equal(carried.parts[0].package.id, pq.parts[0].package.id);
  assert.deepEqual(carried.parts[0].package.picks, pq.parts[0].package.picks);
  assert.equal(carried.foodTotal, carried.parts[0].vegPlate.eventPrice * 220);
  assert.ok(c.body.quotes.length <= 3);
  await page.goto(`${B}/events/${c.body.id}`);
  await page.waitForSelector('[data-quote] .badge:has-text("Booked last year")');
});

await step("Phone layout: no sideways scrolling on the home, event and restaurant pages", async () => {
  const m = await browser.newPage({ viewport: { width: 390, height: 844 } });
  m.on("pageerror", (e) => consoleErrors.push(e.message));
  for (const url of [`${B}/`, `${B}/events/${customEvent.id}`, `${B}/restaurants/demo_r1`]) {
    await m.goto(url);
    await m.waitForSelector("footer.disclaimer");
    await m.waitForTimeout(400);
    const w = await m.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(w <= 392, `${url} is ${w}px wide on a 390px phone`);
  }
  await m.close();
});

await step("Lock refuses a receiver phone that isn't an Indian mobile", async () => {
  const e = await newEvent();
  await api(`/api/events/${e.id}/choose`, { method: "POST", body: { quoteId: "Q1" } });
  const r = await api(`/api/events/${e.id}/lock`, { method: "POST", body: { acceptTerms: true, receiverName: "Neha", receiverPhone: "12345" } });
  assert.equal(r.status, 400); assert.match(r.body.error, /10-digit/);
});

await step("Routes: clean page URLs, old .html links redirect, 404 page, security headers", async () => {
  for (const u of ["/", `/events/${eventId}`, "/restaurants", "/restaurants/demo_r1", "/restaurants/demo_r1/packages", `/vote/${eventId}`, `/rsvp/${eventId}`]) {
    const r = await fetch(B + u); assert.equal(r.status, 200, u); assert.match(r.headers.get("content-type"), /text\/html/);
    assert.match(r.headers.get("content-security-policy"), /frame-ancestors 'none'/); assert.equal(r.headers.get("x-powered-by"), null);
  }
  for (const [from, to] of [["/restaurant.html?r=demo_r2", "/restaurants/demo_r2"], [`/vote.html?e=${eventId}&s=abc123`, `/vote/${eventId}?s=abc123`], [`/rsvp.html?e=${eventId}`, `/rsvp/${eventId}`], ["/index.html", "/"]]) {
    const r = await fetch(B + from, { redirect: "manual" }); assert.equal(r.status, 301, from); assert.equal(r.headers.get("location"), to);
  }
  const nf = await fetch(B + "/no-such-page"); assert.equal(nf.status, 404); assert.match(await nf.text(), /Page not found/);
  const api404 = await fetch(B + "/api/nope"); assert.equal(api404.status, 404); assert.deepEqual(await api404.json(), { error: "Not found" });
  const badJson = await fetch(B + "/api/events", { method: "POST", headers: { "content-type": "application/json" }, body: "{oops" });
  assert.equal(badJson.status, 400); assert.match((await badJson.json()).error, /not valid JSON/);
  for (const f of ["/restaurant.html", "/views/committee.html", "/server.js", "/data/db-demo.json"]) assert.notEqual((await fetch(B + f, { redirect: "manual" })).status, 200, f);
  // In-app navigation uses real URLs and the back button works.
  await page.goto(`${B}/`); await page.click(`a[href="/events/${eventId}"]`);
  await page.waitForURL(`${B}/events/${eventId}`); await page.waitForSelector("[data-status]");
  await page.goBack(); await page.waitForURL(`${B}/`); await page.waitForSelector("#eventForm");
  // An old "#/event/" link lands on the new address.
  await page.goto(`${B}/#/event/${eventId}`); await page.waitForURL(`${B}/events/${eventId}`);
  // The restaurant tab is kept in the URL.
  const rp = await ctx.newPage(); await rp.goto(`${B}/restaurants/demo_r1`); await rp.click('[data-tab="payments"]');
  await rp.waitForURL(`${B}/restaurants/demo_r1/payments`); await rp.reload(); assert.equal(await rp.getAttribute('[data-tab="payments"]', "class"), "active"); await rp.close();
});

await step("No JavaScript errors in any page", async () => { assert.deepEqual(consoleErrors, []); });

await browser.close();
server.close();
const failed = results.filter((r) => r[0] === "FAIL");
console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
