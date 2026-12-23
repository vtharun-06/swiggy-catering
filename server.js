// Swiggy Event Orders: student prototype server.
// Pages: / (committee home), /events/:id, /restaurants[/:rid[/:tab]], /vote/:id, /rsvp/:id. JSON API under /api.
import express from "express";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createSwiggy, SwiggyError } from "./src/swiggy/index.js";
import { DEMO_SETTINGS, DEMO_RESTAURANTS } from "./src/swiggy/demo-data.js";
import { createDb, sessionStore } from "./src/db.js";
import { smartParseBrief } from "./src/ai.js";
import { briefFromForm } from "./src/domain/brief.js";
import { buildQuotes, DEFAULT_SETTINGS, flattenMenu, eligibility } from "./src/domain/quotes.js";
import { validatePackage, validatePicks, packageFit, packagePreview, packageQuote, customQuote, demoPackagesFor } from "./src/domain/packages.js";
import { normaliseIndianMobile } from "./src/domain/contact.js";
import { checkHeadcountChange, cancellationCharge, priceLockInfo, deliveryPlan, CANCELLATION_SLABS, hoursUntil } from "./src/domain/rules.js";
import { splitPayment, MCP_ORDER_CAP } from "./src/domain/money.js";
import { approvalPackPdf } from "./src/pdf.js";
import QRCode from "qrcode";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
// On Vercel the filesystem is read-only except /tmp, and live Swiggy sign-in needs a localhost redirect,
// so the hosted site always runs in demo mode with its data in /tmp (reset when the server restarts).
const HOSTED = !!process.env.VERCEL;
const MODE = !HOSTED && process.env.SWIGGY_MODE === "live" ? "live" : "demo";
const DATA_DIR = process.env.DATA_DIR || (HOSTED ? "/tmp/event-orders-data" : path.join(here, "data"));
const MAX_RESTAURANTS = 6; // keep lookups small: no bulk catalogue export
const TRACK_MIN_INTERVAL_MS = 10000; // Swiggy: poll no faster than every 10 seconds
const HOUR = 3600 * 1000;
const REPLY_WINDOW_HOURS = 4; // restaurants reply to a locked booking within 4 hours
const WINDOW_REMINDER_HOURS = 60; // remind the committee 12 hours before the 48-hour headcount window closes
// Demo licence numbers: clearly marked, not real FSSAI numbers.
const DEMO_FSSAI = { demo_r1: "DEMO-FSSAI-0001", demo_r2: "DEMO-FSSAI-0002", demo_r3: "DEMO-FSSAI-0003", demo_r4: "DEMO-FSSAI-0004", demo_r5: "DEMO-FSSAI-0005", demo_r6: "DEMO-FSSAI-0006" };

export function createApp({ mode = MODE, dataDir = DATA_DIR, port = PORT, hosted = HOSTED } = {}) {
  const swiggy = createSwiggy({ mode, dataDir, redirectUrl: `http://localhost:${port}/oauth/callback` });
  // Hosted (serverless) demo: one copy of the data per browser session, restored from the browser when lost.
  const db = createDb(path.join(dataDir, `db-${mode}.json`), { multi: hosted, init: (d) => seed(d) });
  function seed(data) {
  data.notifications ||= [];
  data.myRestaurants ||= [];
  if (mode === "demo") {
    for (const [id, s] of Object.entries(DEMO_SETTINGS)) {
      const r = DEMO_RESTAURANTS.find((x) => x.id === id);
      if (!data.restaurants[id]) data.restaurants[id] = { id, name: r?.name, settings: { ...DEFAULT_SETTINGS, ...s } };
      const rec = data.restaurants[id];
      if (r) {
        rec.info ||= { areaName: r.areaName, avgRating: r.avgRating };
        rec.menuItems ||= flattenMenu({ categories: r.menu });
        if (!rec.packages) rec.packages = s.eventOrders === false ? [] : demoPackagesFor(rec.menuItems);
      }
      rec.fssai ||= { number: DEMO_FSSAI[id], verified: true, demo: true };
    }
  }
  }
  const placing = new Set(); // events with an order being placed right now
  const trackCache = new Map(); // orderId -> { at, data }

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", true);
  // Security headers. Scripts and styles come only from this site; the app is never framed.
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    });
    if (req.secure) res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    next();
  });
  if (hosted) {
    app.use((req, res, next) => {
      const sid = String(req.get("x-demo-session") || req.query.s || "").replace(/[^\w-]/g, "").slice(0, 40) || "anon";
      sessionStore.run(sid, () => {
        res.set("x-db-rev", String(db.data.rev || 0));
        const json = res.json.bind(res);
        // The browser says which copy it holds; if this server's copy is newer, send it along so the browser can
        // keep it (the next request may land on a different server).
        const known = Number(req.get("x-demo-rev"));
        // This server has an older copy than the browser: don't act on it. The browser sends its copy and retries.
        if (Number.isFinite(known) && known > (db.data.rev || 0) && req.path !== "/api/_restore") {
          res.set("x-db-rev", String(db.data.rev || 0));
          return res.status(409).json({ error: "Demo data is being restored, please try again.", demoBehind: true });
        }
        res.json = (body) => {
          const rev = db.data.rev || 0;
          res.set("x-db-rev", String(rev));
          return json(Number.isFinite(known) && rev > known ? { __demoWrapped: true, body, snapshot: db.data } : body);
        };
        next();
      });
    });
  }
  app.use(express.json({ limit: "3mb" }));
  if (hosted) {
    app.post("/api/_restore", (req, res) => res.json({ restored: db.restore(req.body?.data) }));
  }
  app.use(express.static(path.join(here, "public"), { index: false, redirect: false, maxAge: hosted ? "1h" : 0 }));

  // Pages. Each is a small HTML shell; the page script reads its ids from the URL.
  const VIEWS = path.join(here, "views");
  const page = (name) => (req, res) => res.set("Cache-Control", "no-cache").sendFile(path.join(VIEWS, `${name}.html`));
  const ID = "[A-Za-z0-9_-]{1,40}";
  app.get("/", page("committee"));
  app.get(new RegExp(`^/events/${ID}/?$`), page("committee"));
  app.get(new RegExp(`^/restaurants(/${ID}(/[a-z]{1,20})?)?/?$`), page("restaurant"));
  app.get(new RegExp(`^/vote/${ID}/?$`), page("vote"));
  app.get(new RegExp(`^/rsvp/${ID}/?$`), page("rsvp"));
  // Old addresses from earlier versions of the prototype keep working.
  const keepSession = (req) => (req.query.s ? `?s=${encodeURIComponent(String(req.query.s))}` : "");
  const enc = (v) => encodeURIComponent(String(v || ""));
  app.get("/index.html", (req, res) => res.redirect(301, "/" + keepSession(req)));
  app.get("/restaurant.html", (req, res) => res.redirect(301, (req.query.r ? `/restaurants/${enc(req.query.r)}` : "/restaurants") + keepSession(req)));
  app.get("/vote.html", (req, res) => res.redirect(301, `/vote/${enc(req.query.e)}` + keepSession(req)));
  app.get("/rsvp.html", (req, res) => res.redirect(301, `/rsvp/${enc(req.query.e)}` + keepSession(req)));

  const wrap = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      const status = e instanceof SwiggyError ? 502 : e.status || 500;
      // Expected errors (bad input, not found) explain themselves; unexpected ones are logged and kept generic.
      if (status >= 500 && !(e instanceof SwiggyError)) console.error(e);
      const message = status >= 500 && !(e instanceof SwiggyError) ? "Something went wrong on our side. Please try again." : e.message;
      res.status(status).json({ error: message, authUrl: e.authUrl, fields: e.fields });
    }
  };
  const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
  const getEvent = (id) => { const ev = db.data.events[id]; if (!ev) throw bad("Event not found", 404); return ev; };
  const restaurantRecord = (id, name) => {
    if (!db.data.restaurants[id]) db.data.restaurants[id] = { id, name, settings: { ...DEFAULT_SETTINGS } };
    if (name && !db.data.restaurants[id].name) db.data.restaurants[id].name = name;
    return db.data.restaurants[id];
  };
  const chosenQuote = (ev) => ev.quotes.find((q) => q.id === ev.chosenQuoteId);
  const log = (ev, text) => { (ev.timeline ||= []).push({ at: new Date().toISOString(), text }); };
  const rname = (rid) => db.data.restaurants[rid]?.name || rid;
  // In-app notifications. "to" is "committee" or a restaurant id.
  const notify = (to, eventId, text, kind = "info") => {
    db.data.notifications.unshift({ id: crypto.randomUUID().slice(0, 8), to, eventId, text, kind, at: new Date().toISOString(), read: false });
    if (db.data.notifications.length > 300) db.data.notifications.length = 300;
  };
  // Adds the restaurant's FSSAI status to every part of a quote.
  const decorate = (q) => { q.parts.forEach((p) => { p.fssai = db.data.restaurants[p.restaurantId]?.fssai || null; }); return q; };
  const OPEN_FOR_OPTIONS = ["quoted", "voting", "chosen", "no_quotes"];
  const nextLabel = (ev) => ["Option A", "Option B", "Option C"].find((l) => !ev.quotes.some((q) => q.label === l)) || `Option ${ev.quotes.length + 1}`;
  // Adds a package or custom option to the comparison (max 3), or replaces one.
  function addOption(ev, q, replaceQuoteId) {
    if (!OPEN_FOR_OPTIONS.includes(ev.status)) throw bad("Options can't change after the booking is locked.");
    decorate(q);
    q.id = db.nextId(q.kind === "package" ? "P" : "C");
    if (replaceQuoteId) {
      const i = ev.quotes.findIndex((x) => x.id === replaceQuoteId);
      if (i < 0) throw bad("Pick which option to replace.");
      const old = ev.quotes[i];
      q.label = old.label; ev.quotes[i] = q;
      ev.votes = ev.votes.filter((v) => v.quoteId !== old.id);
      if (ev.chosenQuoteId === old.id) ev.chosenQuoteId = null;
      log(ev, `${q.label} replaced with ${q.kind === "package" ? `package "${q.parts[0].package.name}"` : "a custom quote"} from ${q.parts[0].restaurantName}`);
    } else {
      if (ev.quotes.length >= 3) throw bad("You already have 3 options. Pick one to replace.");
      q.label = nextLabel(ev); ev.quotes.push(q);
      log(ev, `${q.label} added: ${q.kind === "package" ? `package "${q.parts[0].package.name}"` : "custom quote"} from ${q.parts[0].restaurantName}`);
    }
    if (!ev.chosenQuoteId) ev.status = ev.votes.length ? "voting" : "quoted";
    return q;
  }
  const restaurantInfo = (rid) => { const rec = restaurantRecord(rid); return { id: rid, name: rec.name || rid, areaName: rec.info?.areaName, avgRating: rec.info?.avgRating }; };
  const droppedIds = (ev) => Object.entries(ev.restaurantResponses || {}).filter(([, r]) => ["declined", "cancelled", "expired"].includes(r.status)).map(([id]) => id);
  const backupsFor = (ev) => { const dropped = [...new Set([...droppedIds(ev), ...(ev.dropped || [])])]; return ev.quotes.filter((q) => q.id !== ev.chosenQuoteId && !q.parts.some((p) => dropped.includes(p.restaurantId))); };
  // Reminders fire once each: 4 hours with no restaurant reply, and the 48-hour headcount window.
  function runReminders(now = Date.now()) {
    let changed = false;
    for (const ev of Object.values(db.data.events)) {
      ev.reminders ||= {};
      if (ev.status === "locked" && ev.lockedAt) {
        for (const [rid, r] of Object.entries(ev.restaurantResponses || {})) {
          if (r.status === "pending" && !r.reminded && now - new Date(ev.lockedAt).getTime() >= REPLY_WINDOW_HOURS * HOUR) {
            r.reminded = true; changed = true;
            notify("committee", ev.id, `${rname(rid)} hasn't replied to ${ev.brief.name} in 4 hours. You can move to a backup restaurant.`, "warning");
            notify(rid, ev.id, `Reply overdue: ${ev.brief.name} has waited more than 4 hours. Swiggy may move it to another restaurant.`, "warning");
          }
        }
      }
      if (["locked", "confirmed"].includes(ev.status) && !ev.reminders.window48 && ev.brief.eventTime) {
        const h = hoursUntil(ev.brief.eventTime, new Date(now));
        if (h > 0 && h <= WINDOW_REMINDER_HOURS) {
          ev.reminders.window48 = true; changed = true;
          notify("committee", ev.id, h > 48
            ? `Free headcount changes for ${ev.brief.name} close in about ${Math.round(h - 48)} hours (48 hours before the event).`
            : `Free headcount changes for ${ev.brief.name} have closed. Extra people now go as a same-day top-up.`, "warning");
        }
      }
    }
    if (changed) db.save();
  }
  const bookedHeads = (restaurantId, day, exceptEventId) => Object.values(db.data.events)
    .filter((e) => e.id !== exceptEventId && ["locked", "confirmed"].includes(e.status) && e.brief.eventTime?.slice(0, 10) === day)
    .reduce((sum, e) => sum + (chosenQuote(e)?.parts.find((p) => p.restaurantId === restaurantId)?.heads || 0), 0);

  // ---------- Swiggy connection ----------
  app.get("/api/status", wrap(async (req, res) => {
    let connected = true, authUrl = null;
    if (mode === "live") { const st = await swiggy.connect(); connected = st.connected; authUrl = st.authUrl || null; }
    res.json({ mode, connected, authUrl, aiParser: !!process.env.ANTHROPIC_API_KEY, orderCap: MCP_ORDER_CAP });
  }));
  app.get("/oauth/callback", wrap(async (req, res) => {
    if (mode !== "live") return res.redirect("/");
    if (!req.query.code) throw bad("Missing authorization code");
    await swiggy.finishAuth(String(req.query.code));
    res.redirect("/");
  }));
  app.get("/api/qr", wrap(async (req, res) => {
    const text = String(req.query.text || "");
    if (!text.startsWith("upi://")) throw bad("Only UPI links can be turned into a QR code.");
    res.type("image/svg+xml").send(await QRCode.toString(text, { type: "svg", margin: 1, width: 220 }));
  }));
  app.get("/api/addresses", wrap(async (req, res) => res.json(await swiggy.call("get_addresses", {}))));

  // ---------- Event brief and quotes ----------
  app.post("/api/brief/parse", wrap(async (req, res) => res.json(await smartParseBrief(req.body.text || ""))));

  async function findCandidates(brief, addressId, exclude = []) {
    const queries = brief.nonVegCount > 0 ? ["biryani", "meals"] : ["veg meals", "meals"];
    const seen = new Map();
    for (const q of queries) {
      const r = await swiggy.call("search_restaurants", { addressId, query: q });
      for (const x of r.restaurants || []) {
        if (x.availabilityStatus && x.availabilityStatus !== "OPEN") continue; // only OPEN results
        if (x.id && !seen.has(x.id) && !exclude.includes(x.id)) seen.set(x.id, x);
      }
      if (seen.size >= MAX_RESTAURANTS) break;
    }
    const list = [...seen.values()].slice(0, MAX_RESTAURANTS);
    const day = brief.eventTime?.slice(0, 10);
    const candidates = [];
    for (const r of list) {
      const menu = await swiggy.call("get_restaurant_menu", { restaurantId: r.id, addressId, page: 1, pageSize: 8 });
      const rec = restaurantRecord(r.id, r.name);
      rec.info = { areaName: r.areaName, avgRating: r.avgRating };
      rec.menuItems = flattenMenu(menu);
      candidates.push({ restaurant: r, menu, settings: rec.settings, bookedOnDay: day ? bookedHeads(r.id, day) : 0 });
    }
    return candidates;
  }

  async function quoteEvent(ev) {
    const candidates = await findCandidates(ev.brief, ev.addressId, ev.dropped || []);
    const { quotes: auto, excluded } = buildQuotes(ev.brief, candidates);
    // Keep package and custom options the committee added; fill the rest with auto quotes.
    const kept = (ev.quotes || []).filter((q) => q.kind && !(ev.dropped || []).some((d) => q.parts.some((p) => p.restaurantId === d)));
    const quotes = [...kept, ...auto.slice(0, Math.max(0, 3 - kept.length))];
    const labels = ["Option A", "Option B", "Option C"];
    quotes.forEach((q, i) => { decorate(q); q.label = labels[i]; if (!q.kind) q.id = "Q" + (i + 1); });
    ev.quotes = quotes; ev.excluded = excluded;
    ev.menuItems = Object.fromEntries(candidates.map((c) => [c.restaurant.id, flattenMenu(c.menu)]));
    ev.status = quotes.length ? "quoted" : "no_quotes";
    log(ev, quotes.length ? `${quotes.length} quotes built from ${candidates.length} restaurants` : "No restaurant could quote");
  }

  app.post("/api/events", wrap(async (req, res) => {
    let brief;
    if (req.body.form) {
      const r = briefFromForm(req.body.form);
      if (r.errors) throw Object.assign(bad("Please fix the highlighted fields."), { fields: r.errors });
      brief = r.brief;
    } else brief = req.body.brief || await smartParseBrief(req.body.text || "");
    if (brief.missing?.length) throw bad(`Please add: ${brief.missing.join(", ")}`);
    if (hoursUntil(brief.eventTime) < 0) throw bad("The event date is in the past.");
    const ev = {
      id: db.nextId("EV"), createdAt: new Date().toISOString(), rawBrief: req.body.text || "", brief,
      addressId: req.body.addressId, headcount: brief.headcount, votes: [], rsvps: [], orders: [], changes: [], status: "draft",
      templateOf: req.body.templateOf || null,
    };
    await quoteEvent(ev);
    db.data.events[ev.id] = ev;
    notify("committee", ev.id, ev.quotes.length ? `${ev.quotes.length} quotes ready for ${brief.name}.` : `No restaurant could quote for ${brief.name}.`, ev.quotes.length ? "info" : "warning");
    db.save();
    res.json(ev);
  }));
  app.get("/api/events", wrap(async (req, res) => res.json(Object.values(db.data.events).sort((a, b) => b.createdAt.localeCompare(a.createdAt)))));
  app.get("/api/events/:id", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    runReminders();
    const pendingTooLong = ev.status === "locked" && ev.lockedAt && Date.now() - new Date(ev.lockedAt).getTime() >= REPLY_WINDOW_HOURS * HOUR && Object.values(ev.restaurantResponses || {}).some((r) => r.status === "pending");
    res.json({
      ...ev, priceLock: ev.brief.eventTime ? priceLockInfo(ev.brief.eventTime) : null, slabs: CANCELLATION_SLABS, plan: ev.brief.eventTime ? deliveryPlan(ev.brief.eventTime, ev.headcount) : null,
      backups: ev.status === "needs_rebook" || pendingTooLong ? backupsFor(ev).map((q) => q.id) : [], pendingTooLong,
      saved: db.data.myRestaurants.map((r) => r.restaurantId),
    });
  }));
  app.post("/api/events/:id/requote", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    if (["locked", "confirmed", "completed", "cancelled"].includes(ev.status)) throw bad("Booking is already locked.");
    if (ev.status === "needs_rebook") { ev.dropped = [...new Set([...(ev.dropped || []), ...droppedIds(ev)])]; ev.payment = null; ev.restaurantResponses = null; }
    await quoteEvent(ev); ev.votes = []; ev.chosenQuoteId = null; db.save(); res.json(ev);
  }));

  // ---------- Vote and choose ----------
  app.post("/api/events/:id/vote", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    const name = String(req.body.name || "").trim();
    if (!name) throw bad("Enter your name to vote.");
    if (!ev.quotes.some((q) => q.id === req.body.quoteId)) throw bad("Pick one of the options.");
    if (!["quoted", "voting", "chosen"].includes(ev.status)) throw bad("Voting is closed.");
    ev.votes = ev.votes.filter((v) => v.name.toLowerCase() !== name.toLowerCase());
    ev.votes.push({ name, quoteId: req.body.quoteId, at: new Date().toISOString() });
    if (!ev.chosenQuoteId) ev.status = "voting";
    notify("committee", ev.id, `${name} voted for ${ev.quotes.find((q) => q.id === req.body.quoteId).label} on ${ev.brief.name}.`);
    db.save();
    res.json({ tally: tally(ev), votes: ev.votes.length });
  }));
  const tally = (ev) => Object.fromEntries(ev.quotes.map((q) => [q.id, ev.votes.filter((v) => v.quoteId === q.id).length]));
  app.get("/api/events/:id/public", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    res.json({ id: ev.id, brief: ev.brief, quotes: ev.quotes, status: ev.status, tally: tally(ev), chosenQuoteId: ev.chosenQuoteId });
  }));
  app.post("/api/events/:id/choose", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    if (!ev.quotes.some((q) => q.id === req.body.quoteId)) throw bad("Unknown option.");
    if (["locked", "confirmed", "completed"].includes(ev.status)) throw bad("Booking is already locked.");
    ev.chosenQuoteId = req.body.quoteId; ev.status = "chosen";
    log(ev, `Committee head chose ${chosenQuote(ev).label}`); db.save(); res.json(ev);
  }));

  // ---------- Lock (simulated payment and advance) ----------
  app.post("/api/events/:id/lock", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    const q = chosenQuote(ev);
    if (!q) throw bad("Choose an option first.");
    if (ev.status !== "chosen") throw bad("This booking cannot be locked now.");
    if (!req.body.acceptTerms) throw bad("Please accept the headcount and cancellation rules.");
    if (!String(req.body.receiverName || "").trim() || !req.body.receiverPhone) throw bad("Add the name and phone of the person receiving the food.");
    const rcvPhone = normaliseIndianMobile(req.body.receiverPhone);
    if (!rcvPhone) throw bad("Enter the receiver's 10-digit Indian mobile number.");
    ev.receiver = { name: String(req.body.receiverName).trim().slice(0, 60), phone: rcvPhone, gateNote: String(req.body.gateNote || "").slice(0, 200) };
    ev.lockedAt = new Date().toISOString(); ev.lockedHeadcount = ev.headcount;
    ev.payment = { ...splitPayment(q.foodTotal), paidByCommittee: q.total, method: "Simulated (prototype)", status: "paid" };
    ev.restaurantResponses = Object.fromEntries(q.parts.map((p) => [p.restaurantId, { status: "pending", at: ev.lockedAt }]));
    ev.status = "locked";
    log(ev, `Booking locked. Committee paid ${q.total} (simulated). Waiting for restaurant confirmation.`);
    q.parts.forEach((p) => notify(p.restaurantId, ev.id, `New event booking: ${ev.brief.name}, ${p.heads} people. Reply within 4 hours.`, "action"));
    db.save(); res.json(ev);
  }));

  // ---------- Headcount, RSVP, cancellation ----------
  app.post("/api/events/:id/headcount", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    if (!["locked", "confirmed"].includes(ev.status)) throw bad("Headcount can change after the booking is locked.");
    const n = Number(req.body.headcount);
    const check = checkHeadcountChange(ev.lockedHeadcount, n, ev.brief.eventTime);
    if (!check.ok && check.needsRestaurantApproval) {
      const change = { id: crypto.randomUUID().slice(0, 8), from: ev.headcount, to: n, status: "pending_restaurant", at: new Date().toISOString() };
      ev.changes.push(change); log(ev, `Asked restaurant to approve headcount ${ev.headcount} → ${n}`);
      chosenQuote(ev).parts.forEach((p) => notify(p.restaurantId, ev.id, `${ev.brief.name}: committee asks to change headcount ${ev.headcount} → ${n}. Approve or reject.`, "action"));
      db.save();
      return res.json({ ok: false, pending: true, change, reason: check.reason });
    }
    if (!check.ok) throw bad(check.reason);
    applyHeadcount(ev, n, "within ±10%"); db.save();
    res.json({ ok: true, headcount: ev.headcount });
  }));
  function applyHeadcount(ev, n, why) {
    const q = chosenQuote(ev);
    const ratio = n / ev.headcount;
    ev.changes.push({ from: ev.headcount, to: n, status: "applied", why, at: new Date().toISOString() });
    // Scale each restaurant's share and the bill proportionally.
    let left = n;
    q.parts.forEach((p, i) => {
      const heads = i === q.parts.length - 1 ? left : Math.round(p.heads * ratio); left -= heads;
      const veg = Math.min(heads, Math.round(p.vegHeads * ratio)); p.vegHeads = veg; p.nonVegHeads = heads - veg; p.heads = heads;
      p.food = veg * p.vegPlate.eventPrice + p.nonVegHeads * (p.nonVegPlate?.eventPrice || 0);
    });
    const oldTotal = q.total;
    q.foodTotal = q.parts.reduce((x, p) => x + p.food, 0);
    q.gst = Math.round(q.foodTotal * 0.05); q.packaging = Math.round(q.packaging * ratio);
    q.total = q.foodTotal + q.gst + q.packaging + q.delivery + q.fee;
    ev.payment = { ...ev.payment, ...splitPayment(q.foodTotal), paidByCommittee: q.total };
    ev.headcount = n;
    log(ev, `Headcount changed to ${n} (${why}). Bill ${oldTotal} → ${q.total}.`);
  }
  app.post("/api/events/:id/rsvp", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    const name = String(req.body.name || "").trim();
    const diet = ["veg", "nonveg", "jain", "vegan"].includes(req.body.diet) ? req.body.diet : null;
    if (!name || !diet) throw bad("Enter a name and pick a diet.");
    ev.rsvps = ev.rsvps.filter((r) => r.name.toLowerCase() !== name.toLowerCase());
    ev.rsvps.push({ name, diet, allergy: String(req.body.allergy || "").slice(0, 80) });
    db.save(); res.json(labelSummary(ev));
  }));
  const labelSummary = (ev) => {
    const c = { veg: 0, nonveg: 0, jain: 0, vegan: 0 };
    ev.rsvps.forEach((r) => c[r.diet]++);
    return { counts: c, allergies: ev.rsvps.filter((r) => r.allergy).map((r) => ({ name: r.name, allergy: r.allergy })), total: ev.rsvps.length };
  };
  app.get("/api/events/:id/labels", wrap(async (req, res) => res.json(labelSummary(getEvent(req.params.id)))));
  app.post("/api/events/:id/cancel", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    if (!["locked", "confirmed"].includes(ev.status)) throw bad("Only a locked booking can be cancelled.");
    const c = cancellationCharge(ev.brief.eventTime, ev.payment.foodTotal);
    ev.cancellation = { by: "committee", ...c, refund: ev.payment.paidByCommittee - c.charge, at: new Date().toISOString() };
    ev.status = "cancelled"; log(ev, `Committee cancelled: charge ${c.charge} (${c.label}), refund ${ev.cancellation.refund}`);
    chosenQuote(ev).parts.forEach((p) => notify(p.restaurantId, ev.id, `${ev.brief.name} was cancelled by the committee. Cancellation charge: ₹${c.charge} (${c.label}).`, "warning"));
    db.save(); res.json(ev);
  }));

  // ---------- Real Swiggy orders (tasting and same-day top-up), under the cap ----------
  app.post("/api/events/:id/order/prepare", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    const q = chosenQuote(ev) || ev.quotes.find((x) => x.id === req.body.quoteId);
    if (!q) throw bad("Choose an option first.");
    const kind = req.body.kind === "topup" ? "topup" : "tasting";
    const part = q.parts[0];
    const addressId = ev.addressId;
    let lines;
    if (kind === "tasting") {
      lines = [...part.vegPlate.items, ...(part.nonVegPlate?.items || [])].filter((v, i, a) => a.findIndex((x) => x.id === v.id) === i).map((i) => ({ item: i, qty: 1 }));
    } else {
      const extra = Number(req.body.extraPeople);
      if (!Number.isInteger(extra) || extra <= 0) throw bad("Enter how many extra people turned up.");
      const vegExtra = Math.round(extra * (ev.brief.vegCount / ev.brief.headcount));
      const mainVeg = part.vegPlate.items[0], mainNv = part.nonVegPlate?.items[0];
      lines = [{ item: mainVeg, qty: vegExtra }, ...(mainNv ? [{ item: mainNv, qty: extra - vegExtra }] : [])].filter((l) => l.qty > 0);
      if (!mainNv && extra - vegExtra > 0) lines[0].qty = extra;
    }
    await swiggy.call("flush_food_cart", {});
    const build = async (ls) => swiggy.call("update_food_cart", { restaurantId: part.restaurantId, restaurantName: part.restaurantName, addressId, cartItems: ls.map((l) => ({ menu_item_id: l.item.id, quantity: l.qty })) });
    await build(lines);
    let cart = (await swiggy.call("get_food_cart", { addressId, restaurantName: part.restaurantName })).data;
    const requested = lines.reduce((x, l) => x + l.qty, 0);
    // Stay under the Builders Club cap by trimming quantities, largest line first.
    let guard = 0;
    while (cart.pricing.to_pay > MCP_ORDER_CAP && guard++ < 200) {
      const big = lines.filter((l) => l.qty > 0).sort((a, b) => b.qty - a.qty)[0];
      if (!big || lines.reduce((x, l) => x + l.qty, 0) <= 1) break;
      big.qty -= 1;
      await swiggy.call("update_food_cart", { restaurantId: part.restaurantId, restaurantName: part.restaurantName, addressId, cartItems: [{ menu_item_id: big.item.id, quantity: big.qty }] });
      cart = (await swiggy.call("get_food_cart", { addressId, restaurantName: part.restaurantName })).data;
    }
    if (cart.pricing.to_pay > MCP_ORDER_CAP) throw bad(`Even one item is above the ₹${MCP_ORDER_CAP} cap.`);
    const covered = lines.reduce((x, l) => x + l.qty, 0);
    const token = crypto.randomUUID();
    ev.pendingOrder = { token, kind, restaurantId: part.restaurantId, restaurantName: part.restaurantName, requested, covered, cart, at: Date.now() };
    db.save();
    res.json({ token, kind, cart, requested, covered, note: covered < requested ? `The prototype can place up to ₹${MCP_ORDER_CAP} through Swiggy MCP, so this real order covers ${covered} of ${requested} portions. In the full product the rest is added to the same delivery.` : null });
  }));

  app.post("/api/events/:id/order/place", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    const p = ev.pendingOrder;
    if (!p || p.token !== req.body.token) throw bad("This order was already placed or has expired. Prepare it again.", 409);
    if (placing.has(ev.id)) throw bad("An order is already being placed.", 409);
    placing.add(ev.id);
    ev.pendingOrder = null; db.save(); // one tap = one order: the token is used up before calling Swiggy
    try {
      const paymentMethod = req.body.paymentMethod === "Cash" ? "Cash" : "UPI";
      const args = { addressId: ev.addressId, paymentMethod, ...(paymentMethod === "UPI" ? { generateUPIQR: true } : {}) };
      let r;
      try { r = await swiggy.call("place_food_order", args); }
      catch (e) {
        // Not idempotent: never retry blindly. Check whether the order went through.
        const active = await swiggy.call("get_food_orders", { addressId: ev.addressId, activeOnly: true }).catch(() => null);
        const recent = active?.orders?.find((o) => o.restaurantId === p.restaurantId);
        if (recent) { r = { orderId: recent.orderId, status: recent.orderStatus, recovered: true }; }
        else throw bad(`${e.message}. No new order found. Check the Swiggy app before trying again.`, 502);
      }
      const order = { kind: p.kind, orderId: r.orderId, paasId: r.paasId || null, status: r.status, paymentMethod, amount: r.totalAmount ?? p.cart.pricing.to_pay, restaurantName: p.restaurantName, covered: p.covered, requested: p.requested, upiIntentUrl: r.upiIntentUrl || null, addressId: r.addressId, cartId: r.cartId, lat: r.lat, lng: r.lng, pollMs: Math.max(r.pollingIntervalInMs || 10000, 10000), at: new Date().toISOString() };
      ev.orders.push(order);
      log(ev, `${p.kind === "topup" ? "Top-up" : "Tasting"} order ${order.orderId} placed on Swiggy (${order.status})`);
      db.save(); res.json(order);
    } finally { placing.delete(ev.id); }
  }));

  app.post("/api/events/:id/order/:orderId/payment", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    const o = ev.orders.find((x) => x.orderId === req.params.orderId);
    if (!o || !o.paasId) throw bad("No UPI payment for this order.");
    const s = await swiggy.call("check_payment_status", { paasId: o.paasId, orderId: o.orderId, addressId: o.addressId, cartId: o.cartId, lat: o.lat, lng: o.lng });
    if (s.isTerminalSuccess && !s.confirmed && o.status === "PENDING_PAYMENT") {
      await swiggy.call("confirm_order", { orderId: o.orderId, addressId: o.addressId, cartId: o.cartId, lat: o.lat, lng: o.lng });
      o.status = "CONFIRMED"; log(ev, `Payment received, order ${o.orderId} confirmed`);
    } else if (s.isTerminalSuccess) { o.status = "CONFIRMED"; }
    else if (s.isTerminalFailure) { o.status = "PAYMENT_FAILED"; }
    db.save(); res.json({ ...s, orderStatus: o.status });
  }));
  if (mode === "demo") {
    app.post("/api/demo/pay/:paasId", wrap(async (req, res) => res.json({ ok: swiggy.markPaid(req.params.paasId) })));
  }

  app.get("/api/events/:id/order/:orderId/track", wrap(async (req, res) => {
    getEvent(req.params.id);
    const id = req.params.orderId;
    const hit = trackCache.get(id);
    if (hit && Date.now() - hit.at < TRACK_MIN_INTERVAL_MS) return res.json({ ...hit.data, cached: true, nextPollMs: TRACK_MIN_INTERVAL_MS - (Date.now() - hit.at) });
    const data = await swiggy.call("track_food_order", { orderId: id });
    trackCache.set(id, { at: Date.now(), data });
    res.json({ ...data, cached: false, nextPollMs: TRACK_MIN_INTERVAL_MS });
  }));
  app.get("/api/orders/history", wrap(async (req, res) => {
    const addressId = req.query.addressId;
    res.json(await swiggy.call("get_food_orders", { addressId, orderCount: 15 }));
  }));

  // ---------- After the event ----------
  app.get("/api/events/:id/approval-pack.pdf", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="approval-pack-${ev.id}.pdf"`);
    approvalPackPdf(ev, res);
  }));
  app.post("/api/events/:id/complete", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    if (ev.status !== "confirmed") throw bad("Only a confirmed booking can be marked as delivered.");
    const score = (k) => { const n = Number(req.body[k]); if (!(n >= 1 && n <= 5)) throw bad("Rate quantity, temperature and timing from 1 to 5."); return n; };
    ev.feedback = { quantity: score("quantity"), temperature: score("temperature"), timing: score("timing"), comment: String(req.body.comment || "").slice(0, 300), private: true, at: new Date().toISOString() };
    ev.status = "completed";
    ev.payment.balanceReleasedAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    log(ev, "Event delivered. Balance released to restaurant the next day. Private feedback sent.");
    chosenQuote(ev).parts.forEach((p) => notify(p.restaurantId, ev.id, `${ev.brief.name} delivered. Private feedback received; balance released tomorrow.`));
    db.save(); res.json(ev);
  }));
  app.post("/api/events/:id/clone", wrap(async (req, res) => {
    const src = getEvent(req.params.id);
    const eventTime = req.body.eventTime;
    if (!eventTime || hoursUntil(eventTime) < 0) throw bad("Pick a future date for the new event.");
    const brief = { ...src.brief, eventTime: new Date(eventTime).toISOString(), headcount: Number(req.body.headcount) || src.brief.headcount, missing: [] };
    const scale = brief.headcount / src.brief.headcount;
    brief.vegCount = Math.round(src.brief.vegCount * scale); brief.nonVegCount = brief.headcount - brief.vegCount;
    const srcQ = chosenQuote(src);
    const ev = { id: db.nextId("EV"), createdAt: new Date().toISOString(), rawBrief: `Same as ${src.brief.name} (${src.id})`, brief, addressId: src.addressId, headcount: brief.headcount, votes: [], rsvps: [], orders: [], changes: [], status: "draft", templateOf: src.id, lastYearRestaurants: srcQ ? srcQ.parts.map((p) => p.restaurantId) : [] };
    await quoteEvent(ev);
    // Carry last year's package and dishes forward when the restaurant still offers it.
    const lastPkg = srcQ?.kind === "package" ? srcQ.parts[0] : null;
    if (lastPkg) {
      const rec = restaurantRecord(lastPkg.restaurantId);
      const pkg = (rec.packages || []).find((x) => x.id === lastPkg.package.id);
      const picks = pkg && validatePicks(pkg, lastPkg.package.picks || {});
      if (pkg && packageFit(brief, pkg, rec.settings).ok && !picks.errors) {
        const q = packageQuote(brief, restaurantInfo(lastPkg.restaurantId), rec.settings, pkg, picks.chosen);
        addOption(ev, q, ev.quotes.length >= 3 ? ev.quotes[ev.quotes.length - 1].id : null);
        log(ev, `Last year's package "${pkg.name}" from ${rec.name} carried forward.`);
      } else log(ev, `Last year's package from ${rname(lastPkg.restaurantId)} isn't available for this date or size.`);
    }
    db.data.events[ev.id] = ev; db.save(); res.json(ev);
  }));

  // ---------- Restaurant dashboard ----------
  app.get("/api/restaurants", wrap(async (req, res) => res.json(Object.values(db.data.restaurants).map((r) => ({ id: r.id, name: r.name || r.id, optedIn: !!r.settings.optedIn, eventOrders: r.settings.eventOrders !== false })))));
  app.get("/api/restaurants/:rid/settings", wrap(async (req, res) => res.json(restaurantRecord(req.params.rid).settings)));
  app.put("/api/restaurants/:rid/settings", wrap(async (req, res) => {
    const rec = restaurantRecord(req.params.rid);
    const b = req.body;
    const intIn = (v, lo, hi, name) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw bad(`${name} must be a whole number from ${lo} to ${hi}.`); return n; };
    const s = {
      ...rec.settings,
      eventOrders: !!b.eventOrders,
      maxPerDay: intIn(b.maxPerDay, 1, 5000, "Max plates a day"),
      maxPerSlot: intIn(b.maxPerSlot, 1, 5000, "Max plates a slot"),
      minHeadcount: intIn(b.minHeadcount, 1, 1000, "Minimum headcount"),
      noticeHours: intIn(b.noticeHours, 1, 720, "Notice (hours)"),
      bigOrderNoticeHours: intIn(b.bigOrderNoticeHours, 1, 720, "Notice for big orders (hours)"),
      bigOrderThreshold: intIn(b.bigOrderThreshold, 1, 5000, "Big order threshold"),
      eventDiscount: (() => { const d = Number(b.eventDiscountPct); if (!(d >= 0 && d <= 50)) throw bad("Event discount must be 0 to 50%."); return d / 100; })(),
      blockedDates: String(b.blockedDates || "").split(/[,\s]+/).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)),
      priceClauseKg: b.priceClauseKg ? Number(b.priceClauseKg) : null,
      deliveryMode: b.deliveryMode === "own" ? "own" : "swiggy",
      packing: b.packing === "trays" ? "trays" : "boxed",
      optedIn: true,
    };
    if (s.maxPerSlot > s.maxPerDay) throw bad("Max plates a slot cannot be more than max plates a day.");
    rec.settings = s; db.save(); res.json(s);
  }));
  const eventsFor = (rid) => Object.values(db.data.events).filter((e) => chosenQuote(e)?.parts.some((p) => p.restaurantId === rid) && ["locked", "confirmed", "completed", "cancelled", "needs_rebook"].includes(e.status));
  const viewFor = (e, rid) => {
    const part = chosenQuote(e).parts.find((p) => p.restaurantId === rid);
    const plan = deliveryPlan(e.brief.eventTime, part.heads);
    return {
      eventId: e.id, name: e.brief.name, eventTime: e.brief.eventTime, venue: e.brief.venue, specialRequests: e.brief.specialRequests || "", campusRules: e.brief.campusRules || "", status: e.status, response: e.restaurantResponses?.[rid]?.status,
      packageName: part.package?.name || null, packageSlots: part.package?.slots || null, customMenu: part.custom?.menu || null,
      heads: part.heads, vegHeads: part.vegHeads, nonVegHeads: part.nonVegHeads, jain: e.brief.jainCount, vegan: e.brief.veganCount,
      vegPlate: part.vegPlate, nonVegPlate: part.nonVegPlate, food: part.food, payout: Math.round(part.food * 0.9),
      advance: Math.round(part.food * 0.9 * 0.5), receiver: e.receiver, plan, budgetPerHead: e.brief.budgetPerHead,
      respondBy: e.lockedAt ? new Date(new Date(e.lockedAt).getTime() + 4 * 3600 * 1000).toISOString() : null,
      pendingChanges: e.changes.filter((c) => c.status === "pending_restaurant"), labels: labelSummary(e), feedback: e.feedback || null, cancellation: e.cancellation || null,
    };
  };
  app.get("/api/restaurants/:rid/inbox", wrap(async (req, res) => res.json(eventsFor(req.params.rid).map((e) => viewFor(e, req.params.rid)).sort((a, b) => a.eventTime.localeCompare(b.eventTime)))));
  app.post("/api/restaurants/:rid/events/:eid/respond", wrap(async (req, res) => {
    const rid = req.params.rid; const ev = getEvent(req.params.eid);
    const r = ev.restaurantResponses?.[rid];
    if (!r || r.status !== "pending" || ev.status !== "locked") throw bad("Nothing to respond to.");
    if (req.body.action === "accept") {
      r.status = "accepted"; r.at = new Date().toISOString();
      log(ev, `${restaurantRecord(rid).name || rid} accepted. Advance released (simulated).`);
      notify("committee", ev.id, `${rname(rid)} accepted ${ev.brief.name}.`, "success");
      if (Object.values(ev.restaurantResponses).every((x) => x.status === "accepted")) { ev.status = "confirmed"; log(ev, "All restaurants confirmed."); notify("committee", ev.id, `${ev.brief.name} is confirmed by every restaurant.`, "success"); }
    } else if (req.body.action === "decline") {
      r.status = "declined"; ev.status = "needs_rebook"; ev.chosenQuoteId = ev.chosenQuoteId; // keep for history
      ev.refund = { amount: ev.payment.paidByCommittee, reason: "Restaurant declined within its 4-hour window" };
      log(ev, `${restaurantRecord(rid).name || rid} declined. Full refund (simulated). Committee picks another option.`);
      const b = backupsFor(ev);
      notify("committee", ev.id, `${rname(rid)} declined ${ev.brief.name}. Full refund. ${b.length ? `Backup ready: ${b[0].label} (${b[0].parts.map((p) => p.restaurantName).join(" + ")}).` : "Get fresh quotes to find a backup."}`, "warning");
    } else throw bad("Action must be accept or decline.");
    db.save(); res.json(viewFor(ev, rid));
  }));
  app.post("/api/restaurants/:rid/events/:eid/cancel", wrap(async (req, res) => {
    const rid = req.params.rid; const ev = getEvent(req.params.eid);
    if (ev.restaurantResponses?.[rid]?.status !== "accepted" || !["confirmed", "locked"].includes(ev.status)) throw bad("Only an accepted booking can be cancelled.");
    const part = chosenQuote(ev).parts.find((p) => p.restaurantId === rid);
    const c = cancellationCharge(ev.brief.eventTime, part.food);
    ev.restaurantResponses[rid].status = "cancelled";
    ev.cancellation = { by: "restaurant", restaurantId: rid, ...c, refund: ev.payment.paidByCommittee, at: new Date().toISOString() };
    ev.status = "needs_rebook";
    log(ev, `Restaurant cancelled: it pays ${c.charge} (${c.label}). Committee refunded in full; Swiggy rebooks.`);
    const b = backupsFor(ev);
    notify("committee", ev.id, `${rname(rid)} cancelled ${ev.brief.name}. Full refund. ${b.length ? `Backup ready: ${b[0].label} (${b[0].parts.map((p) => p.restaurantName).join(" + ")}).` : "Get fresh quotes to find a backup."}`, "warning");
    db.save(); res.json(ev.cancellation);
  }));
  app.post("/api/restaurants/:rid/events/:eid/changes/:cid", wrap(async (req, res) => {
    const ev = getEvent(req.params.eid);
    const ch = ev.changes.find((c) => c.id === req.params.cid && c.status === "pending_restaurant");
    if (!ch) throw bad("No pending change.");
    if (req.body.approve) { ch.status = "approved"; applyHeadcount(ev, ch.to, "approved by restaurant"); notify("committee", ev.id, `${rname(req.params.rid)} approved headcount ${ch.to} for ${ev.brief.name}.`, "success"); }
    else { ch.status = "rejected"; log(ev, `Restaurant rejected headcount change to ${ch.to}`); notify("committee", ev.id, `${rname(req.params.rid)} rejected headcount ${ch.to} for ${ev.brief.name}.`, "warning"); }
    db.save(); res.json(ch);
  }));
  app.post("/api/events/:id/rebook", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    if (ev.status !== "needs_rebook") throw bad("Nothing to rebook.");
    const backups = backupsFor(ev);
    const alt = req.body?.quoteId ? backups.find((q) => q.id === req.body.quoteId) : backups[0];
    if (req.body?.quoteId && !alt) throw bad("That option isn't available as a backup.");
    if (!alt) throw bad("No backup option left. Use Get fresh quotes to find another restaurant.");
    ev.dropped = [...new Set([...(ev.dropped || []), ...droppedIds(ev)])];
    ev.chosenQuoteId = alt.id; ev.status = "chosen"; ev.payment = null; ev.restaurantResponses = null; ev.cancellation = null; ev.refund = null;
    log(ev, `Rebooked on ${alt.label}. Lock it to confirm.`); db.save(); res.json(ev);
  }));
  app.get("/api/restaurants/:rid/calendar", wrap(async (req, res) => {
    const rid = req.params.rid; const s = restaurantRecord(rid).settings;
    const days = {};
    eventsFor(rid).filter((e) => ["locked", "confirmed"].includes(e.status)).forEach((e) => {
      const d = e.brief.eventTime.slice(0, 10);
      const heads = chosenQuote(e).parts.find((p) => p.restaurantId === rid).heads;
      (days[d] ||= { date: d, booked: 0, events: [] }).booked += heads; days[d].events.push({ id: e.id, name: e.brief.name, heads });
    });
    res.json({ maxPerDay: s.maxPerDay, blockedDates: s.blockedDates, days: Object.values(days).sort((a, b) => a.date.localeCompare(b.date)) });
  }));
  app.get("/api/restaurants/:rid/payments", wrap(async (req, res) => {
    const rid = req.params.rid;
    const rows = eventsFor(rid).map((e) => {
      const part = chosenQuote(e).parts.find((p) => p.restaurantId === rid);
      const payout = Math.round(part.food * 0.9);
      const r = e.restaurantResponses?.[rid]?.status;
      const advance = ["accepted"].includes(r) ? Math.round(payout / 2) : 0;
      const balance = e.status === "completed" ? payout - advance : 0;
      const cancelIn = e.cancellation?.by === "committee" ? Math.round(e.cancellation.charge * 0.9) : 0;
      const cancelOut = e.cancellation?.by === "restaurant" && e.cancellation.restaurantId === rid ? -e.cancellation.charge : 0;
      return { eventId: e.id, name: e.brief.name, date: e.brief.eventTime, food: part.food, commission: part.food - payout, payout, advance, balance, cancellation: cancelIn + cancelOut, status: e.status };
    });
    res.json({ rows, totals: rows.reduce((t, r) => ({ advance: t.advance + r.advance, balance: t.balance + r.balance, cancellation: t.cancellation + r.cancellation }), { advance: 0, balance: 0, cancellation: 0 }) });
  }));
  app.get("/api/restaurants/:rid/feedback", wrap(async (req, res) => res.json(eventsFor(req.params.rid).filter((e) => e.feedback).map((e) => ({ eventId: e.id, name: e.brief.name, ...e.feedback })))));
  app.get("/api/restaurants/:rid/leads", wrap(async (req, res) => {
    // Event demand by month across campus events (all restaurants), to spot quiet-month leads.
    const months = {};
    Object.values(db.data.events).forEach((e) => { if (!e.brief.eventTime) return; const m = e.brief.eventTime.slice(0, 7); (months[m] ||= { month: m, events: 0, heads: 0, unbooked: 0 }); months[m].events++; months[m].heads += e.headcount; if (["quoted", "voting", "chosen", "no_quotes", "needs_rebook"].includes(e.status)) months[m].unbooked++; });
    res.json(Object.values(months).sort((a, b) => a.month.localeCompare(b.month)));
  }));

  // Committee moves on when a restaurant hasn't replied within 4 hours.
  app.post("/api/events/:id/release-noreply", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    if (ev.status !== "locked" || !ev.lockedAt || Date.now() - new Date(ev.lockedAt).getTime() < REPLY_WINDOW_HOURS * HOUR) throw bad("Restaurants still have time to reply (4 hours from locking).");
    const late = Object.entries(ev.restaurantResponses || {}).filter(([, r]) => r.status === "pending");
    if (!late.length) throw bad("Every restaurant has replied.");
    late.forEach(([rid, r]) => { r.status = "expired"; notify(rid, ev.id, `${ev.brief.name} moved to another restaurant: no reply within 4 hours.`, "warning"); });
    ev.status = "needs_rebook";
    ev.refund = { amount: ev.payment.paidByCommittee, reason: "No restaurant reply within 4 hours" };
    log(ev, `No reply from ${late.map(([rid]) => rname(rid)).join(", ")} within 4 hours. Full refund (simulated); committee picks a backup.`);
    db.save(); res.json(ev);
  }));

  // ---------- Notifications ----------
  const audience = (q) => (q.to === "committee" || db.data.restaurants[q.to] ? q.to : null);
  app.get("/api/notifications", wrap(async (req, res) => {
    const to = audience(req.query); if (!to) throw bad("Say who the notifications are for.");
    runReminders();
    const mine = db.data.notifications.filter((n) => n.to === to);
    res.json({ unread: mine.filter((n) => !n.read).length, items: mine.slice(0, 30) });
  }));
  app.post("/api/notifications/:nid/read", wrap(async (req, res) => {
    const n = db.data.notifications.find((x) => x.id === req.params.nid); if (!n) throw bad("Notification not found", 404);
    n.read = true; db.save(); res.json(n);
  }));
  app.post("/api/notifications/read-all", wrap(async (req, res) => {
    const to = audience(req.body || {}); if (!to) throw bad("Say who the notifications are for.");
    let count = 0; db.data.notifications.forEach((n) => { if (n.to === to && !n.read) { n.read = true; count++; } });
    db.save(); res.json({ marked: count });
  }));

  // ---------- Event packages (restaurant side) ----------
  app.get("/api/restaurants/:rid/menu", wrap(async (req, res) => res.json({ items: restaurantRecord(req.params.rid).menuItems || [] })));
  app.get("/api/restaurants/:rid/packages", wrap(async (req, res) => { const rec = restaurantRecord(req.params.rid); res.json({ packages: rec.packages || [], fssai: rec.fssai || null }); }));
  app.post("/api/restaurants/:rid/packages", wrap(async (req, res) => {
    const rec = restaurantRecord(req.params.rid);
    if (!rec.menuItems?.length) throw bad("Your menu isn't loaded yet. It appears after Swiggy shows you to a committee.");
    const { pkg, errors } = validatePackage(req.body || {}, rec.menuItems);
    if (errors) throw Object.assign(bad(errors[0]), { fields: { list: errors } });
    rec.packages ||= [];
    const i = req.body.id ? rec.packages.findIndex((x) => x.id === req.body.id) : -1;
    if (req.body.id && i < 0) throw bad("Package not found", 404);
    if (i < 0 && rec.packages.length >= 10) throw bad("You can offer up to 10 packages.");
    if (rec.packages.some((x, j) => j !== i && x.name.toLowerCase() === pkg.name.toLowerCase())) throw bad("You already have a package with this name.");
    pkg.id = i >= 0 ? rec.packages[i].id : `pkg_${crypto.randomUUID().slice(0, 6)}`;
    if (i >= 0) rec.packages[i] = pkg; else rec.packages.push(pkg);
    db.save(); res.json(pkg);
  }));
  app.delete("/api/restaurants/:rid/packages/:pid", wrap(async (req, res) => {
    const rec = restaurantRecord(req.params.rid);
    const before = (rec.packages || []).length;
    rec.packages = (rec.packages || []).filter((x) => x.id !== req.params.pid);
    if (rec.packages.length === before) throw bad("Package not found", 404);
    db.save(); res.json({ ok: true });
  }));

  // ---------- Build your own package (committee side) ----------
  app.get("/api/events/:id/packages", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    const out = [];
    for (const rid of Object.keys(ev.menuItems || {})) {
      if ((ev.dropped || []).includes(rid)) continue;
      const rec = restaurantRecord(rid);
      for (const pkg of rec.packages || []) {
        const fit = packageFit(ev.brief, pkg, rec.settings);
        out.push({ restaurantId: rid, restaurantName: rec.name, rating: rec.info?.avgRating ?? null, area: rec.info?.areaName || "", fssai: rec.fssai || null, package: pkg, fit, preview: packagePreview(ev.brief, pkg) });
      }
    }
    out.sort((a, b) => (b.fit.ok - a.fit.ok) || a.preview.allInPerHead - b.preview.allInPerHead);
    res.json(out);
  }));
  app.post("/api/events/:id/package-option", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    if (!OPEN_FOR_OPTIONS.includes(ev.status)) throw bad("Options can't change after the booking is locked.");
    const { restaurantId, packageId, picks, replaceQuoteId } = req.body || {};
    if (!ev.menuItems?.[restaurantId] || (ev.dropped || []).includes(restaurantId)) throw bad("This restaurant isn't available for this event.");
    const rec = restaurantRecord(restaurantId);
    const pkg = (rec.packages || []).find((x) => x.id === packageId);
    if (!pkg) throw bad("Package not found", 404);
    const fit = packageFit(ev.brief, pkg, rec.settings);
    if (!fit.ok) throw bad(`This package can't be booked for your event: ${fit.reasons.join(", ")}.`);
    const v = validatePicks(pkg, picks || {});
    if (v.errors) throw bad(v.errors[0]);
    if (ev.quotes.some((q) => q.kind === "package" && q.id !== replaceQuoteId && q.parts[0].restaurantId === restaurantId && q.parts[0].package.id === pkg.id && JSON.stringify(q.parts[0].package.picks) === JSON.stringify(Object.fromEntries(v.chosen.map((c, i) => [i, c.dishes.map((d) => d.id)]))))) throw bad("This exact package is already one of your options.");
    const q = addOption(ev, packageQuote(ev.brief, restaurantInfo(restaurantId), rec.settings, pkg, v.chosen), replaceQuoteId);
    db.save(); res.json(q);
  }));

  // ---------- Custom quote requests and call requests ----------
  const openRestaurants = (ev) => Object.keys(ev.menuItems || {}).filter((rid) => !(ev.dropped || []).includes(rid) && eligibility(ev.brief, restaurantRecord(rid).settings).ok);
  app.get("/api/events/:id/restaurants", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    res.json(openRestaurants(ev).map((rid) => ({ id: rid, name: rname(rid), fssai: restaurantRecord(rid).fssai || null, rating: restaurantRecord(rid).info?.avgRating ?? null })));
  }));
  app.post("/api/events/:id/custom-requests", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    if (!OPEN_FOR_OPTIONS.includes(ev.status)) throw bad("Custom quotes can be asked for before the booking is locked.");
    const rid = req.body?.restaurantId; const message = String(req.body?.message || "").trim();
    if (!openRestaurants(ev).includes(rid)) throw bad("Pick a restaurant that can take this event.");
    if (message.length < 10) throw bad("Describe what you need in at least 10 characters, e.g. dishes, spice level, serving style.");
    if (message.length > 500) throw bad("Keep the request under 500 characters.");
    ev.customRequests ||= [];
    if (ev.customRequests.some((r) => r.restaurantId === rid && r.status === "pending")) throw bad("You already have a pending request with this restaurant.");
    const r = { id: crypto.randomUUID().slice(0, 6), restaurantId: rid, restaurantName: rname(rid), message, status: "pending", at: new Date().toISOString() };
    ev.customRequests.push(r);
    log(ev, `Custom quote asked from ${r.restaurantName}`);
    notify(rid, ev.id, `Custom quote request for ${ev.brief.name} (${ev.headcount} people): "${message.slice(0, 80)}"`, "action");
    db.save(); res.json(r);
  }));
  app.post("/api/events/:id/custom-requests/:reqId/add", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    const r = (ev.customRequests || []).find((x) => x.id === req.params.reqId);
    if (!r || r.status !== "replied") throw bad("This custom quote isn't ready to add.");
    const q = addOption(ev, structuredClone(r.quote), req.body?.replaceQuoteId);
    r.status = "added"; r.quoteId = q.id;
    db.save(); res.json(q);
  }));
  app.post("/api/events/:id/call-request", wrap(async (req, res) => {
    const ev = getEvent(req.params.id);
    const rid = req.body?.restaurantId;
    if (!ev.menuItems?.[rid] && !chosenQuote(ev)?.parts.some((p) => p.restaurantId === rid)) throw bad("Pick a restaurant from this event.");
    const name = String(req.body?.name || "").trim();
    if (!name) throw bad("Enter your name so the restaurant knows who to ask for.");
    const phone = normaliseIndianMobile(req.body?.phone);
    if (!phone) throw bad("Enter a 10-digit Indian mobile number (starting 6, 7, 8 or 9).");
    const topic = String(req.body?.topic || "").trim().slice(0, 200);
    ev.callRequests ||= [];
    const c = { id: crypto.randomUUID().slice(0, 6), restaurantId: rid, name: name.slice(0, 60), phone, topic, status: "open", at: new Date().toISOString() };
    ev.callRequests.push(c);
    log(ev, `Call requested from ${rname(rid)}`);
    notify(rid, ev.id, `${c.name} asked for a call about ${ev.brief.name}: ${phone}${topic ? ` (${topic})` : ""}`, "action");
    db.save(); res.json(c);
  }));
  app.get("/api/restaurants/:rid/requests", wrap(async (req, res) => {
    const rid = req.params.rid;
    const out = [];
    for (const e of Object.values(db.data.events)) {
      const base = { eventId: e.id, name: e.brief.name, eventTime: e.brief.eventTime, headcount: e.headcount, vegCount: e.brief.vegCount, budgetPerHead: e.brief.budgetPerHead, venue: e.brief.venue, campusRules: e.brief.campusRules || "", status: e.status };
      (e.customRequests || []).filter((r) => r.restaurantId === rid).forEach((r) => out.push({ ...base, type: "custom", request: r }));
      (e.callRequests || []).filter((c) => c.restaurantId === rid).forEach((c) => out.push({ ...base, type: "call", request: c }));
    }
    res.json(out.sort((a, b) => b.request.at.localeCompare(a.request.at)));
  }));
  app.post("/api/restaurants/:rid/requests/:eid/:reqId", wrap(async (req, res) => {
    const rid = req.params.rid; const ev = getEvent(req.params.eid);
    const r = (ev.customRequests || []).find((x) => x.id === req.params.reqId && x.restaurantId === rid);
    if (!r || r.status !== "pending") throw bad("Nothing to reply to.");
    if (!OPEN_FOR_OPTIONS.includes(ev.status)) throw bad("The committee has already locked its booking.");
    if (req.body?.action === "decline") {
      r.status = "declined"; r.reply = { note: String(req.body.note || "").slice(0, 200) };
      notify("committee", ev.id, `${rname(rid)} can't do the custom quote for ${ev.brief.name}.${r.reply.note ? ` "${r.reply.note}"` : ""}`, "warning");
    } else if (req.body?.action === "reply") {
      const price = Number(req.body.pricePerHead);
      if (!Number.isInteger(price) || price < 50 || price > 2000) throw bad("Price per head must be a whole number from ₹50 to ₹2,000.");
      const menu = String(req.body.menu || "").trim();
      if (!menu) throw bad("List the dishes in your offer.");
      const reply = { pricePerHead: price, menu: menu.slice(0, 600), note: String(req.body.note || "").slice(0, 200) };
      r.reply = reply; r.status = "replied";
      r.quote = decorate(customQuote(ev.brief, restaurantInfo(rid), restaurantRecord(rid).settings, reply));
      notify("committee", ev.id, `${rname(rid)} sent a custom quote for ${ev.brief.name}: ₹${r.quote.allInPerHead} per head all-in. Add it as an option.`, "success");
    } else throw bad("Action must be reply or decline.");
    log(ev, `${rname(rid)} ${r.status === "replied" ? "replied to" : "declined"} the custom quote request`);
    db.save(); res.json(r);
  }));
  app.post("/api/restaurants/:rid/calls/:eid/:cid/done", wrap(async (req, res) => {
    const ev = getEvent(req.params.eid);
    const c = (ev.callRequests || []).find((x) => x.id === req.params.cid && x.restaurantId === req.params.rid);
    if (!c) throw bad("Call request not found", 404);
    c.status = "done"; db.save(); res.json(c);
  }));

  // ---------- My restaurants (saved by the committee, carried into next year) ----------
  app.get("/api/my-restaurants", wrap(async (req, res) => res.json(db.data.myRestaurants.map((r) => ({ ...r, name: rname(r.restaurantId), fssai: db.data.restaurants[r.restaurantId]?.fssai || null })))));
  app.post("/api/my-restaurants", wrap(async (req, res) => {
    const rid = req.body?.restaurantId;
    if (!db.data.restaurants[rid]) throw bad("Unknown restaurant.");
    let phone = null;
    if (req.body.phone) { phone = normaliseIndianMobile(req.body.phone); if (!phone) throw bad("Enter a 10-digit Indian mobile number, or leave the phone empty."); }
    const note = String(req.body.note || "").trim().slice(0, 120);
    const existing = db.data.myRestaurants.find((r) => r.restaurantId === rid);
    if (existing) { if (phone) existing.phone = phone; if (note) existing.note = note; }
    else db.data.myRestaurants.push({ restaurantId: rid, phone, note, savedAt: new Date().toISOString() });
    db.save(); res.json(db.data.myRestaurants.find((r) => r.restaurantId === rid));
  }));
  app.delete("/api/my-restaurants/:rid", wrap(async (req, res) => {
    const before = db.data.myRestaurants.length;
    db.data.myRestaurants = db.data.myRestaurants.filter((r) => r.restaurantId !== req.params.rid);
    if (db.data.myRestaurants.length === before) throw bad("Not in your saved restaurants.", 404);
    db.save(); res.json({ ok: true });
  }));

  // Unknown API paths get JSON; unknown pages get a friendly 404 page.
  app.use("/api", (req, res) => res.status(404).json({ error: "Not found" }));
  app.use((req, res) => res.status(404).set("Cache-Control", "no-cache").sendFile(path.join(VIEWS, "404.html")));
  // Bad JSON bodies and anything else that slips through.
  app.use((err, req, res, next) => {
    if (err.type === "entity.parse.failed") return res.status(400).json({ error: "The request body is not valid JSON." });
    if (err.type === "entity.too.large") return res.status(413).json({ error: "The request is too large." });
    console.error(err);
    res.status(500).json({ error: "Something went wrong on our side. Please try again." });
  });

  return { app, swiggy, db, runReminders };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { app } = createApp();
  app.listen(PORT, () => console.log(`Swiggy Event Orders running on http://localhost:${PORT} (${MODE} mode)`));
}
