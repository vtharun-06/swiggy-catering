// Hosted-demo check (Vercel): two hosted-mode servers behind a round-robin proxy: every request may land on a server that lacks the data.
import http from "node:http";
import { createRequire } from "node:module";
import { createApp } from "../server.js";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = createRequire("/opt/node22/lib/node_modules/")("playwright")); }
const listen = (app, port) => new Promise((r) => { const s = app.listen(port, () => r(s)); });
const A = await listen(createApp({ mode: "demo", dataDir: "/tmp/eo-hosted-a", hosted: true }).app, 4101);
const B = await listen(createApp({ mode: "demo", dataDir: "/tmp/eo-hosted-b", hosted: true }).app, 4102);
let n = 0; const hits = { 4101: 0, 4102: 0 };
const proxy = http.createServer((req, res) => {
  n++; const port = Math.random() < 0.5 ? 4102 : 4101; hits[port]++;
  const up = http.request({ host: "127.0.0.1", port, path: req.url, method: req.method, headers: req.headers }, (u) => { res.writeHead(u.statusCode, u.headers); u.pipe(res); });
  req.pipe(up);
}).listen(4100);
const b = await chromium.launch(); const ctx = await b.newContext({ acceptDownloads: true }); const p = await ctx.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log("PASS", name); } catch (e) { failed++; console.log("FAIL", name, e.message.split("\n")[0]); } };
const FORM = { name: "Two-server test dinner", meal: "dinner", eventTime: new Date(Date.now() + 12 * 864e5).toISOString(), headcount: 200, vegCount: 120, jainCount: 0, veganCount: 0, budgetPerHead: 220, venue: "Seminar Hall" };
const P = "http://127.0.0.1:4100";
let ev;
await step("create event through the page", async () => {
  await p.goto(P + "/");
  ev = await p.evaluate(async (form) => (await import("/common.js")).api("/api/events", { method: "POST", body: { addressId: "addr_demo_1", form } }), FORM);
  await p.goto(`${P}/#/event/${ev.id}`); await p.reload(); await p.waitForSelector("[data-choose]", { timeout: 15000 });
});
await step("reload event page 6 times (random servers)", async () => {
  for (let i = 0; i < 6; i++) { await p.reload(); await p.waitForSelector("[data-choose]", { timeout: 15000 }); }
});
let chosen;
await step("choose and lock", async () => {
  const q = await p.getAttribute("[data-choose]", "data-choose");
  await p.click(`[data-choose=${q}]`);
  try { await p.waitForSelector("#lockBtn", { timeout: 15000 }); } catch (e) { console.log("ERR:", await p.locator(".error").allTextContents(), await p.evaluate(() => JSON.parse(localStorage.getItem("eo-demo-snapshot")).rev)); throw e; }
  await p.fill("#rcvName", "Kiran"); await p.fill("#rcvPhone", "9800000000"); await p.fill("#gate", "Gate 1"); await p.check("#accept");
  await p.click("#lockBtn"); await p.waitForSelector('[data-status="locked"]', { timeout: 15000 });
  chosen = (await p.evaluate(async (id) => (await import("/common.js")).api(`/api/events/${id}`), ev.id)).quotes.find((x) => x.id === q);
});
await step("restaurant accepts in another tab", async () => {
  const r = await ctx.newPage(); r.on("dialog", (d) => d.accept());
  for (const part of chosen.parts) {
    await r.goto(`${P}/restaurant.html?r=${part.restaurantId}`);
    await r.waitForSelector(`[data-event=${ev.id}] [data-respond=accept]`, { timeout: 15000 });
    await r.click(`[data-event=${ev.id}] [data-respond=accept]`);
    await r.waitForSelector(`[data-event=${ev.id}] [data-response]:has-text("accepted")`, { timeout: 15000 });
  }
  await p.reload(); await p.waitForSelector('[data-status="confirmed"]', { timeout: 15000 });
});
await step("approval pack PDF fetched (twice, random servers)", async () => {
  for (let i = 0; i < 2; i++) {
    const got = p.waitForResponse((r) => r.url().includes("approval-pack.pdf") && r.status() === 200, { timeout: 20000 });
    await p.click("#packLink");
    const r = await got;
    if (!String(r.headers()["content-type"]).includes("pdf")) throw new Error("type " + r.headers()["content-type"]);
    const body = await r.body(); if (body.slice(0, 4).toString() !== "%PDF") throw new Error("not a pdf");
    for (const pg of ctx.pages()) if (pg !== p && !pg.url().includes("restaurant")) await pg.close().catch(() => {});
  }
});
await step("a different browser does not see this event", async () => {
  const o = await (await b.newContext()).newPage(); await o.goto(`${P}/#/event/${ev.id}`);
  await o.waitForSelector(".error", { timeout: 10000 });
});
console.log("hits", hits, "page errors", errs);
await b.close(); proxy.close(); A.close(); B.close(); process.exit(failed ? 1 : 0);
