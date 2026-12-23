// Committee app: create an event, compare quotes, vote, lock, manage, and wrap up.
import { api, inr, when, time, esc, $, showError, statusBadge, renderHeader, dot, ratingChip, fssaiBadge, withSession, openFile, isHostedDemo } from "/js/common.js";

// Hosted demo: fetch the PDF through the app so the server has this browser's data first.
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("#packLink");
  if (a && isHostedDemo()) { e.preventDefault(); openFile(a.getAttribute("href")); }
});

const app = $("#app");
let STATUS = {};
let trackTimer = null;

// Routes: "/" is the home page, "/events/:id" is one event. Old "#/event/:id" links are moved to the new address.
function moveLegacyHash() {
  const legacy = location.hash.match(/^#\/event\/(\w+)/);
  if (legacy) history.replaceState(null, "", `/events/${legacy[1]}${location.search}`);
  return !!legacy;
}
moveLegacyHash();
window.addEventListener("popstate", route);
window.addEventListener("hashchange", () => { if (moveLegacyHash()) route(); });
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("a[data-nav]");
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault(); navigate(a.getAttribute("href"));
});
(async () => { STATUS = await renderHeader("committee", { audience: () => "committee" }); route(); })();

export function navigate(path) { history.pushState(null, "", path); route(); window.scrollTo(0, 0); }

function route() {
  clearInterval(trackTimer);
  const m = location.pathname.match(/^\/events\/(\w+)\/?$/);
  if (m) { document.title = "Event · Swiggy Event Orders"; return renderEvent(m[1]); }
  document.title = "Swiggy Event Orders · Book food for your college event";
  renderHome();
}

// ---------------- Home: new event + list ----------------
async function renderHome() {
  app.innerHTML = `
    <div class="hero"><h1>Book food for your event</h1>
    <p>Fill in the event details. You'll get 3 comparable quotes from Swiggy restaurants near the venue, or build your own package. Fields marked * are required.</p></div>
    <div class="card" id="eventForm">
      <div class="grid2">
        <div class="field"><label for="f_name">Event name *</label><input id="f_name" maxlength="80" placeholder="Fest dinner"><div class="field-error" data-err="name"></div></div>
        <div class="field"><label for="f_meal">Meal *</label><select id="f_meal"><option value="">Pick one</option><option value="breakfast">Breakfast</option><option value="lunch">Lunch</option><option value="snacks">Snacks</option><option value="dinner">Dinner</option></select><div class="field-error" data-err="meal"></div></div>
        <div class="field"><label for="f_date">Date *</label><input id="f_date" type="date"><div class="field-error" data-err="eventTime"></div></div>
        <div class="field"><label for="f_time">Serving time *</label><input id="f_time" type="time"></div>
        <div class="field"><label for="f_headcount">Total people *</label><input id="f_headcount" type="number" min="20" max="2000" step="1" placeholder="450"><div class="field-error" data-err="headcount"></div></div>
        <div class="field"><label for="f_budget">Budget per head, all-in (₹) *</label><input id="f_budget" type="number" min="50" max="2000" step="1" placeholder="180"><div class="field-error" data-err="budgetPerHead"></div></div>
        <div class="field"><label for="f_veg">Of them, veg *</label><input id="f_veg" type="number" min="0" step="1" placeholder="315"><div class="muted" id="f_nonveg"></div><div class="field-error" data-err="vegCount"></div></div>
        <div class="field"><label for="f_venue">Venue *</label><input id="f_venue" maxlength="80" placeholder="Main Auditorium"><div class="field-error" data-err="venue"></div></div>
        <div class="field"><label for="f_jain">Of the veg, Jain (no onion, no garlic)</label><input id="f_jain" type="number" min="0" step="1" value="0"><div class="field-error" data-err="jainCount"></div></div>
        <div class="field"><label for="f_vegan">Of the veg, vegan</label><input id="f_vegan" type="number" min="0" step="1" value="0"><div class="field-error" data-err="veganCount"></div></div>
      </div>
      <div class="field"><label for="f_special">Special requests (optional)</label>
        <textarea id="f_special" maxlength="500" placeholder="e.g. Less spicy, serve by 8:15 pm, 10 people with nut allergy, no plastic cutlery"></textarea>
        <div class="muted"><span id="f_count">0</span>/500</div><div class="field-error" data-err="specialRequests"></div></div>
      <div class="field"><label for="f_campus">Campus rules for vendors (optional)</label>
        <textarea id="f_campus" maxlength="300" placeholder="e.g. No gas cylinders on campus, enter by Gate 2 only, vehicles out by 10 pm, no plastic"></textarea>
        <div class="muted">Shown to the restaurant on its booking card and in the approval pack.</div><div class="field-error" data-err="campusRules"></div></div>
      <div class="row">
        <div style="flex:1;min-width:0;max-width:100%"><label for="address">Deliver to (your saved Swiggy address) *</label><select id="address" style="width:100%"><option>Loading…</option></select></div>
        <div style="align-self:flex-end"><button id="create">Get 3 quotes</button></div>
      </div>
      <div id="preview"></div>
    </div>
    <div class="card"><h2>Your events</h2><div id="events" class="muted">Loading…</div></div>
    <div class="card"><h2>My restaurants</h2><p class="muted">Restaurants your committee saved, with the contact number you got on the call. They're marked on next year's quotes.</p><div id="myRestaurants" class="muted">Loading…</div></div>
    <div class="card"><h2>Past Swiggy orders <span class="live-tag">Swiggy MCP</span></h2><div id="history" class="muted">Loading…</div></div>`;

  api("/api/addresses").then((a) => {
    const def = a.resolution?.defaultAddressId;
    $("#address").innerHTML = (a.addresses || []).map((x) => `<option value="${esc(x.id)}" ${x.id === def ? "selected" : ""}>${esc(x.addressTag || x.addressCategory || "Address")}: ${esc(x.addressLine)}</option>`).join("") || "<option value=''>No saved address. Add one in the Swiggy app.</option>";
  }).catch((e) => showError($("#preview"), e));

  $("#f_date").min = new Date().toISOString().slice(0, 10);
  const nonVeg = () => {
    const h = Number($("#f_headcount").value), v = Number($("#f_veg").value);
    $("#f_nonveg").textContent = $("#f_headcount").value && $("#f_veg").value !== "" && v <= h ? `Non-veg: ${h - v}` : "";
  };
  $("#f_headcount").oninput = nonVeg; $("#f_veg").oninput = nonVeg;
  $("#f_special").oninput = () => { $("#f_count").textContent = $("#f_special").value.length; };
  $("#create").onclick = async (ev) => {
    document.querySelectorAll("[data-err]").forEach((x) => { x.textContent = ""; });
    $("#preview").innerHTML = "";
    const date = $("#f_date").value, tm = $("#f_time").value;
    const form = {
      name: $("#f_name").value, meal: $("#f_meal").value,
      eventTime: date && tm ? new Date(`${date}T${tm}`).toISOString() : "",
      headcount: $("#f_headcount").value, vegCount: $("#f_veg").value, jainCount: $("#f_jain").value, veganCount: $("#f_vegan").value,
      budgetPerHead: $("#f_budget").value, venue: $("#f_venue").value, specialRequests: $("#f_special").value, campusRules: $("#f_campus").value,
    };
    if (!$("#address").value) return showError($("#preview"), new Error("Pick a delivery address. Add one in the Swiggy app if the list is empty."));
    ev.target.disabled = true; ev.target.textContent = "Finding restaurants…";
    try {
      const e = await api("/api/events", { method: "POST", body: { form, addressId: $("#address").value } });
      navigate(`/events/${e.id}`);
    } catch (e) {
      for (const [k, msg] of Object.entries(e.fields || {})) { const el = document.querySelector(`[data-err="${k}"]`); if (el) el.textContent = msg; }
      showError($("#preview"), e); ev.target.disabled = false; ev.target.textContent = "Get 3 quotes";
    }
  };

  api("/api/events").then((list) => {
    $("#events").innerHTML = list.length ? list.map((e) => `<div class="list-item"><div><a href="/events/${e.id}" data-nav><b>${esc(e.brief.name)}</b></a> <span class="muted">${esc(e.id)}</span><div class="muted">${when(e.brief.eventTime)} · ${e.headcount} people · ${esc(e.brief.venue || "")}</div></div>${statusBadge(e.status)}</div>`).join("") : "No events yet.";
  });
  const drawSaved = () => api("/api/my-restaurants").then((list) => {
    $("#myRestaurants").innerHTML = list.length ? list.map((r) => `<div class="list-item" data-saved="${esc(r.restaurantId)}"><div><b>${esc(r.name)}</b> ${fssaiBadge(r.fssai)}<div class="muted">${r.phone ? `Phone <a href="tel:+91${esc(r.phone)}">${esc(r.phone)}</a>` : "No phone saved"}${r.note ? ` · ${esc(r.note)}` : ""}</div></div><button class="ghost small" data-unsave="${esc(r.restaurantId)}">Remove</button></div>`).join("") : "None saved yet. Save a restaurant from its quote card.";
    document.querySelectorAll("[data-unsave]").forEach((b) => b.onclick = async () => { await api(`/api/my-restaurants/${b.dataset.unsave}`, { method: "DELETE" }); drawSaved(); });
  }).catch((e) => showError($("#myRestaurants"), e));
  drawSaved();
  api(`/api/orders/history`).then((h) => {
    const o = h.orders || [];
    $("#history").innerHTML = o.length ? `<table><tr><th>Order</th><th>Restaurant</th><th>Items</th><th class="num">Total</th><th>Status</th></tr>${o.map((x) => `<tr><td>${esc(x.orderId)}</td><td>${esc(x.restaurantName)}</td><td>${esc(x.orderedItems)}</td><td class="num">${inr(x.orderTotal)}</td><td>${esc(x.orderStatus)}</td></tr>`).join("")}</table>` : "No orders yet.";
  }).catch((e) => showError($("#history"), e));
}

// ---------------- Event page ----------------
const STEPS = [["quoted", "Quotes"], ["voting", "Vote"], ["chosen", "Choose"], ["locked", "Lock & pay"], ["confirmed", "Restaurant confirms"], ["completed", "Delivered"]];
function stepper(status) {
  const order = ["quoted", "voting", "chosen", "locked", "confirmed", "completed"];
  const idx = order.indexOf(status);
  return `<div class="steps">${STEPS.map(([k, t], i) => `<span class="${i < idx ? "done" : i === idx ? "now" : ""}">${i + 1}. ${t}</span>`).join("")}</div>`;
}

async function renderEvent(id) {
  let ev;
  try { ev = await api(`/api/events/${id}`); } catch (e) { return showError(app, e); }
  const chosen = ev.quotes.find((q) => q.id === ev.chosenQuoteId);
  const locked = ["locked", "confirmed", "completed", "cancelled", "needs_rebook"].includes(ev.status);
  const tally = Object.fromEntries(ev.quotes.map((q) => [q.id, ev.votes.filter((v) => v.quoteId === q.id).length]));
  const voteLink = withSession(`${location.origin}/vote/${ev.id}`);

  app.innerHTML = `
    <a href="/" data-nav class="muted">← All events</a>
    <div class="row" style="justify-content:space-between;margin-top:8px"><div><h1>${esc(ev.brief.name)}</h1>
      <div class="muted">${esc(ev.id)} · ${when(ev.brief.eventTime)} · ${ev.headcount} people (veg ${ev.brief.vegCount}, Jain ${ev.brief.jainCount}, vegan ${ev.brief.veganCount}) · ${esc(ev.brief.venue || "")} · budget ${inr(ev.brief.budgetPerHead)} per head</div>${ev.brief.specialRequests ? `<div class="notice" id="specialReq" style="margin-top:6px"><b>Special requests:</b> ${esc(ev.brief.specialRequests)}</div>` : ""}${ev.brief.campusRules ? `<div class="notice purple" id="campusRules" style="margin-top:6px"><b>Campus rules:</b> ${esc(ev.brief.campusRules)}</div>` : ""}</div>
      ${statusBadge(ev.status)}</div>
    ${stepper(ev.status)}
    <div id="msg"></div>
    ${ev.status === "needs_rebook" ? rebookBanner(ev) : ""}
    ${ev.pendingTooLong ? `<div class="notice" id="noReply"><b>No reply in 4 hours.</b> The restaurant hasn't confirmed yet. You can wait, or move to a backup restaurant with a full refund. <button class="small" id="releaseNoReply">Move to a backup</button></div>` : ""}
    ${ev.status === "no_quotes" ? `<div class="error">No restaurant could quote for this event. ${ev.excluded.map((x) => `${esc(x.restaurant.name)}: ${esc(x.reasons.join(", "))}`).join("; ")}</div>` : ""}

    <section class="card"><div class="row" style="justify-content:space-between"><h2>Compare quotes</h2>
      ${locked ? "" : `<button class="secondary" id="requote">Refresh quotes</button>`}</div>
      <p class="muted">Restaurants, dishes and menu prices come live from Swiggy <span class="live-tag">Swiggy MCP</span>. The event price is each restaurant's bulk discount <span class="demo-tag">demo value</span>. All prices include packing, 5% GST, and delivery in waves. Event fee: ₹0 (waived for student committees).</p>
      <div class="grid g3">${ev.quotes.map((q) => quoteCard(q, ev, tally[q.id], locked)).join("")}</div>
      ${ev.excluded?.length ? `<details style="margin-top:12px"><summary class="muted">${ev.excluded.length} restaurant(s) could not quote</summary><ul class="muted">${ev.excluded.map((x) => `<li>${esc(x.restaurant.name)}: ${esc(x.reasons.join(", "))}</li>`).join("")}</ul></details>` : ""}
    </section>

    ${!locked && ev.status !== "no_quotes" ? `<section class="card" id="builder"><h2>Build your own package</h2>
      <p class="muted">Restaurants set the courses and dish choices at one price per head. Pick your dishes and add the package to the comparison.</p>
      <div id="pkgList" class="grid g3"><span class="muted">Loading packages…</span></div><div id="pkgEditor"></div></section>` : ""}
    ${!["completed", "cancelled"].includes(ev.status) ? customSection(ev, locked) : ""}

    ${!locked ? `<section class="card"><h2>Let the committee vote</h2>
      <p>Share this link in your committee group. Each member picks one option.</p>
      <div class="row"><input id="voteLink" value="${esc(voteLink)}" readonly style="flex:1;min-width:280px"><button class="secondary" id="copy">Copy link</button><a class="btn secondary" href="${esc(voteLink)}" target="_blank">Open vote page</a></div>
      <p class="muted">${ev.votes.length} vote(s): ${ev.quotes.map((q) => `${q.label} ${tally[q.id]}`).join(" · ")}</p></section>` : ""}

    ${chosen && !locked ? lockSection(ev, chosen) : ""}
    ${chosen && ["chosen", "locked", "confirmed"].includes(ev.status) ? `<section class="card" id="tasting"><h2>Order a tasting sample <span class="live-tag">real Swiggy order</span></h2>
      <p class="muted">Before you commit, order one plate of each dish from ${esc(chosen.parts[0].restaurantName)}. This is a real Swiggy order, kept under the ₹1,000 limit for Swiggy MCP orders.</p>
      <button id="prepTasting">Prepare tasting order</button><div id="tastingBox"></div></section>` : ""}

    ${["locked", "confirmed"].includes(ev.status) ? manageSection(ev, chosen) : ""}
    ${["confirmed", "completed"].includes(ev.status) ? eventDaySection(ev, chosen) : ""}
    ${ev.status === "confirmed" ? afterSection(ev) : ""}
    ${chosen && ["confirmed", "completed"].includes(ev.status) ? saveSection(ev, chosen) : ""}
    ${["confirmed", "completed", "locked", "cancelled"].includes(ev.status) ? packSection(ev) : ""}
    ${ev.orders.length ? `<section class="card"><h2>Swiggy orders for this event</h2>${ev.orders.map((o) => `<div class="list-item"><div><b>${o.kind === "topup" ? "Same-day top-up" : "Tasting"}</b> · ${esc(o.orderId)} · ${esc(o.restaurantName)} · ${inr(o.amount)} · ${esc(o.paymentMethod)}</div><div><span class="badge" data-order-status="${esc(o.orderId)}">${esc(o.status)}</span> <button class="secondary" data-track="${esc(o.orderId)}">Track</button></div></div>`).join("")}<div id="trackBox"></div></section>` : ""}

    <section class="card"><h2>Activity</h2>${(ev.timeline || []).slice().reverse().map((t) => `<div class="muted">${when(t.at)} · ${esc(t.text)}</div>`).join("")}</section>`;

  bindEvent(ev, chosen, voteLink);
}

function partBody(p, ev) {
  const lastYear = (ev.lastYearRestaurants || []).includes(p.restaurantId);
  const saved = (ev.saved || []).includes(p.restaurantId);
  const head = `<div class="row" style="gap:6px"><b>${esc(p.restaurantName)}</b> ${ratingChip(p.rating)} ${fssaiBadge(p.fssai)}${lastYear ? ' <span class="badge purple">Booked last year</span>' : ""}${saved ? ' <span class="badge orange" data-saved-mark>★ Saved</span>' : ""}${p.optedIn ? "" : ' <span class="demo-tag">not opted in yet</span>'}</div><div class="muted">${esc(p.area || "")}</div>`;
  let body;
  if (p.package) {
    body = `<div><span class="tag-kind pkgtag">Package</span> <b>${esc(p.package.name)}</b> · ${inr(p.vegPlate.eventPrice)} per head</div>
      ${p.package.slots.map((sl) => `<div class="muted" style="margin-top:4px">${esc(sl.slot)}</div>${sl.dishes.map((d) => `<div class="dish">${dot(d.isVeg)}${esc(d.name)}</div>`).join("")}`).join("")}
      <div class="muted">${p.heads} people${p.nonVegHeads ? ` (${p.vegHeads} veg plates, ${p.nonVegHeads} with the non-veg dishes)` : " · everyone gets the veg menu"}</div>`;
  } else if (p.custom) {
    body = `<div><span class="tag-kind custom">Custom quote</span> ${inr(p.vegPlate.eventPrice)} per head for all ${p.heads} people</div>
      ${p.custom.menu.map((d) => `<div class="dish">• ${esc(d)}</div>`).join("")}${p.custom.note ? `<div class="muted">"${esc(p.custom.note)}"</div>` : ""}`;
  } else {
    body = `<div class="muted">${p.heads} people (${p.vegHeads} veg, ${p.nonVegHeads} non-veg)</div>
      <div>${p.vegPlate.items.map((i) => `<div class="dish">${dot(true)}${esc(i.name)}</div>`).join("")}<div class="muted">Veg plate <s>${inr(p.vegPlate.retail)}</s> <b style="color:var(--dark)">${inr(p.vegPlate.eventPrice)}</b></div></div>
      ${p.nonVegPlate && p.nonVegHeads ? `<div style="margin-top:4px">${p.nonVegPlate.items.map((i) => `<div class="dish">${dot(i.isVeg)}${esc(i.name)}</div>`).join("")}<div class="muted">Non-veg plate <s>${inr(p.nonVegPlate.retail)}</s> <b style="color:var(--dark)">${inr(p.nonVegPlate.eventPrice)}</b></div></div>` : ""}`;
  }
  const saveBtn = saved ? "" : `<button class="ghost small" data-save="${esc(p.restaurantId)}">☆ Save to My restaurants</button>`;
  return `<div class="part">${head}${body}${saveBtn}</div>`;
}

function quoteCard(q, ev, votes, locked) {
  const isChosen = q.id === ev.chosenQuoteId;
  return `<div class="quote ${isChosen ? "chosen" : ""}" data-quote="${q.id}" data-kind="${esc(q.kind || "auto")}">
    <div class="row" style="justify-content:space-between"><b>${esc(q.label)}</b>${q.withinBudget ? '<span class="badge green">Within budget</span>' : '<span class="badge red">Over budget</span>'}</div>
    <div class="price">${inr(q.allInPerHead)} <small>per head, all-in</small></div>
    <div class="muted">Total ${inr(q.total)} for ${ev.headcount} people · ${q.parts.length} restaurant${q.parts.length > 1 ? "s" : ""}</div>
    ${q.parts.map((p) => partBody(p, ev)).join("")}
    <details><summary class="muted">Price breakdown</summary><table>
      <tr><td>Food at event price</td><td class="num">${inr(q.foodTotal)}</td></tr><tr><td>GST on food (5%)</td><td class="num">${inr(q.gst)}</td></tr>
      <tr><td>Packing</td><td class="num">${inr(q.packaging)}</td></tr><tr><td>Delivery in 3 waves (${q.riders} rider trips)</td><td class="num">${inr(q.delivery)}</td></tr>
      <tr><td>Event fee (waived for student committees)</td><td class="num">${inr(q.fee)}</td></tr><tr><td><b>Total</b></td><td class="num"><b>${inr(q.total)}</b></td></tr></table>
      <p class="muted">Same food at menu prices: ${inr(q.retailFoodTotal)}</p></details>
    <div class="muted">${votes} vote(s)</div>
    ${locked ? (isChosen ? '<span class="badge orange">Booked</span>' : "") : `<button data-choose="${q.id}" ${isChosen ? "disabled" : ""}>${isChosen ? "Chosen" : "Choose this option"}</button>`}
  </div>`;
}

function rebookBanner(ev) {
  const why = ev.cancellation?.by === "restaurant" ? "cancelled" : Object.values(ev.restaurantResponses || {}).some((r) => r.status === "expired") ? "didn't reply in 4 hours" : "declined";
  const backups = ev.quotes.filter((q) => (ev.backups || []).includes(q.id));
  return `<div class="error" id="rebookBox"><b>The restaurant ${why}.</b> You get a full refund (simulated)${ev.cancellation?.by === "restaurant" ? ` and the restaurant pays a ${inr(ev.cancellation.charge)} charge` : ""}.
    ${backups.length ? `<div style="margin-top:8px"><b>Backup options ready:</b></div>${backups.map((q) => `<div class="list-item"><div>${esc(q.label)}: ${esc(q.parts.map((p) => p.restaurantName).join(" + "))} · <b>${inr(q.allInPerHead)}</b> per head</div><button class="small" data-rebook="${q.id}">Rebook with this</button></div>`).join("")}` : `<div style="margin-top:6px">No backup left in your options.</div>`}
    <div class="row" style="margin-top:8px"><button class="secondary small" id="freshQuotes">Get fresh quotes</button><span class="muted">Fresh quotes leave out the restaurant that ${why === "cancelled" ? "cancelled" : "dropped out"}.</span></div></div>`;
}

function customSection(ev, locked) {
  return `<section class="card" id="customSection"><h2>Need something different?</h2><div class="grid g2">
    ${!locked ? `<div><h3>Ask for a custom quote</h3><p class="muted">Describe a menu the packages don't cover. The restaurant replies with a price per head, and you can add it as an option.</p>
      <div class="field"><label for="crRest">Restaurant</label><select id="crRest"><option value="">Loading…</option></select></div>
      <div class="field"><label for="crMsg">What do you need?</label><textarea id="crMsg" maxlength="500" placeholder="e.g. Kerala sadya on banana leaf, 12 dishes, less spicy"></textarea></div>
      <button id="crSend">Send request</button>
      <div id="crList">${(ev.customRequests || []).map((r) => customRow(r, ev)).join("")}</div></div>` : ""}
    <div><h3>Request a call</h3><p class="muted">Settle campus rules (gas, entry gate, timings) on a quick call. The restaurant gets your number and calls you back.</p>
      <div class="field"><label for="callRest">Restaurant</label><select id="callRest"><option value="">Loading…</option></select></div>
      <div class="grid2"><div class="field"><label for="callName">Your name</label><input id="callName" maxlength="60"></div>
      <div class="field"><label for="callPhone">Mobile number</label><input id="callPhone" inputmode="numeric" placeholder="10-digit mobile"></div></div>
      <div class="field"><label for="callTopic">Topic (optional)</label><input id="callTopic" maxlength="200" placeholder="Gas cylinders, entry gate"></div>
      <button class="secondary" id="callBtn">Request a call</button>
      <div id="callList">${(ev.callRequests || []).map((c) => `<div class="muted" data-call="${esc(c.id)}">Call requested from ${esc(nameOf(ev, c.restaurantId))} for ${esc(c.phone)} · ${c.status === "done" ? "called" : "waiting"}</div>`).join("")}</div></div>
  </div></section>`;
}
const nameOf = (ev, rid) => ev.quotes.flatMap((q) => q.parts).find((p) => p.restaurantId === rid)?.restaurantName || (ev.customRequests || []).find((r) => r.restaurantId === rid)?.restaurantName || rid;

function replaceSelect(ev, id) {
  if (ev.quotes.length < 3) return "";
  return `<select id="${id}" aria-label="Option to replace"><option value="">Replace which option?</option>${ev.quotes.map((q) => `<option value="${q.id}">Replace ${esc(q.label)} (${inr(q.allInPerHead)})</option>`).join("")}</select>`;
}

function customRow(r, ev) {
  const st = { pending: ["Waiting for reply", "orange"], replied: ["Quote received", "green"], declined: ["Declined", "red"], added: ["Added to options", "purple"] }[r.status];
  return `<div class="list-item" data-cr="${esc(r.id)}"><div style="flex:1"><b>${esc(r.restaurantName)}</b> <span class="badge ${st[1]}">${st[0]}</span><div class="muted">"${esc(r.message)}"</div>
    ${r.status === "replied" ? `<div style="margin-top:4px"><b>${inr(r.quote.allInPerHead)}</b> per head all-in (${inr(r.reply.pricePerHead)} food) · ${esc(r.reply.menu)}${r.reply.note ? ` · "${esc(r.reply.note)}"` : ""}</div>
      <div class="row" style="margin-top:6px">${replaceSelect(ev, `crReplace_${r.id}`)}<button class="small" data-add-custom="${esc(r.id)}">Add as an option</button></div>` : ""}
    ${r.status === "declined" && r.reply?.note ? `<div class="muted">"${esc(r.reply.note)}"</div>` : ""}</div></div>`;
}

function saveSection(ev, q) {
  const unsaved = q.parts.filter((p) => !(ev.saved || []).includes(p.restaurantId));
  if (!unsaved.length) return "";
  return `<section class="card" id="saveSection"><h2>Save for next year</h2><p class="muted">Add the restaurant to My restaurants with the number you spoke to. It's marked on next year's quotes and kept in "Same as last year".</p>
    ${unsaved.map((p) => `<div class="row" style="margin-bottom:6px"><b style="min-width:200px">${esc(p.restaurantName)}</b><input data-save-phone="${esc(p.restaurantId)}" placeholder="Contact mobile (optional)" inputmode="numeric"><button class="secondary small" data-save-with-phone="${esc(p.restaurantId)}">Save</button></div>`).join("")}</section>`;
}

function lockSection(ev, q) {
  return `<section class="card" id="lock"><h2>Lock the booking</h2>
    <div class="notice"><b>Rules you agree to</b><ul>
      <li>Headcount can change by up to 10% until 48 hours before. Bigger changes need the restaurant's approval. After that, add extra people as a same-day top-up.</li>
      ${ev.slabs.map((s) => `<li>Cancellation: ${esc(s.label)}. The same charge applies to the restaurant if it cancels, and Swiggy rebooks.</li>`).join("")}
      <li>${esc(ev.priceLock?.text || "")}</li>
      <li>The total is final: no charges are added after you pay.</li></ul></div>
    <div class="grid g2"><div>
      <div class="field"><label for="rcvName">Person receiving the food</label><input id="rcvName" placeholder="Name"></div>
      <div class="field"><label for="rcvPhone">Their phone</label><input id="rcvPhone" placeholder="10-digit mobile"></div>
      <div class="field"><label for="gate">Gate and venue note for riders</label><input id="gate" placeholder="Enter by Gate 1, auditorium back door, ground floor" style="width:100%"></div>
    </div><div>
      <table><tr><td>You pay now (from committee and sponsor money)</td><td class="num"><b>${inr(q.total)}</b></td></tr>
      <tr><td>Advance released to the restaurant on confirmation</td><td class="num">${inr(Math.round(q.foodTotal * 0.9 * 0.5))}</td></tr>
      <tr><td>Swiggy event commission (10%) + fee</td><td class="num">${inr(Math.round(q.foodTotal * 0.1) + q.fee)}</td></tr></table>
      <p class="muted">Payment is simulated in this prototype <span class="demo-tag">demo</span>.</p>
    </div></div>
    <label style="color:var(--dark)"><input type="checkbox" id="accept"> I agree to the headcount and cancellation rules</label>
    <div style="margin-top:10px"><button id="lockBtn">Lock and pay ${inr(q.total)}</button></div></section>`;
}

function manageSection(ev, q) {
  const rsvpLink = withSession(`${location.origin}/rsvp/${ev.id}`);
  const pending = ev.changes.filter((c) => c.status === "pending_restaurant");
  return `<section class="card"><h2>Before the event</h2>
    ${ev.status === "locked" ? `<div class="notice purple">Waiting for ${q.parts.map((p) => `${esc(p.restaurantName)} (${esc(ev.restaurantResponses?.[p.restaurantId]?.status)})`).join(", ")} to confirm. Restaurants reply within 4 hours or Swiggy moves to the next option.</div>` : `<div class="ok">Confirmed by every restaurant. Advance released (simulated).</div>`}
    <div class="grid g2">
      <div><h3>Change headcount</h3><p class="muted">Booked for ${ev.lockedHeadcount}; now ${ev.headcount}. Free changes: ${Math.ceil(ev.lockedHeadcount * 0.9)} to ${Math.floor(ev.lockedHeadcount * 1.1)}, until 48 hours before.</p>
        <div class="row"><input id="newCount" type="number" value="${ev.headcount}" style="width:110px"><button class="secondary" id="changeBtn">Update headcount</button></div>
        ${pending.length ? `<p class="badge orange">Waiting for restaurant to approve ${pending.map((c) => c.to).join(", ")}</p>` : ""}</div>
      <div><h3>Diet labels for each box</h3><p class="muted">Share the RSVP link. Each person picks veg, non-veg, Jain or vegan and any allergy, so boxes are labelled per person.</p>
        <div class="row"><input value="${esc(rsvpLink)}" readonly style="flex:1"><a class="btn secondary" href="${esc(rsvpLink)}" target="_blank">Open RSVP</a></div>
        <p class="muted" id="labels">${ev.rsvps.length} RSVP(s)</p></div>
    </div>
    <h3 style="margin-top:12px">Cancel the booking</h3>
    <p class="muted">Charge if you cancel now: <b id="cancelCharge"></b></p><button class="danger" id="cancelBtn">Cancel booking</button></section>`;
}

function eventDaySection(ev, q) {
  const p = ev.plan;
  return `<section class="card"><h2>Event day</h2>
    <div class="kv"><div>Food ready by</div><div>${time(p.readyBy)} (no earlier than 60 minutes before serving)</div><div>Eat by</div><div>${time(p.eatBy)} (within 4 hours of cooking)</div>
      <div>Receiver</div><div>${esc(ev.receiver?.name)} · ${esc(ev.receiver?.phone)}</div><div>Gate note</div><div>${esc(ev.receiver?.gateNote || "-")}</div></div>
    <div class="grid g3" style="margin-top:12px">${p.waves.map((w) => `<div class="wave"><b>Wave ${w.wave}</b><div class="price" style="font-size:20px">${w.meals} meals</div><div class="muted">Arrives by ${time(w.arriveBy)} · ${w.riders} rider trips</div></div>`).join("")}</div>
    <p class="muted">Delivery waves are planned by the prototype <span class="demo-tag">demo</span>.</p>
    ${ev.status === "confirmed" ? `<h3>More people turned up?</h3><p class="muted">Add a same-day top-up. It's a real Swiggy order from ${esc(q.parts[0].restaurantName)} <span class="live-tag">Swiggy MCP</span>.</p>
      <div class="row"><input id="extra" type="number" min="1" value="5" style="width:90px"> extra people <button id="prepTopup">Prepare top-up</button></div><div id="topupBox"></div>` : ""}
  </section>`;
}

function afterSection(ev) {
  return `<section class="card"><h2>After the event</h2><p class="muted">Rate the food privately. Only the restaurant and Swiggy see it. The restaurant's balance is released the next day.</p>
    <div class="row">${["quantity", "temperature", "timing"].map((k) => `<div><label for="r_${k}">${k[0].toUpperCase() + k.slice(1)}</label><select id="r_${k}">${[5, 4, 3, 2, 1].map((n) => `<option>${n}</option>`).join("")}</select></div>`).join("")}
      <div style="flex:1"><label for="r_comment">Comment</label><input id="r_comment" style="width:100%" placeholder="Optional"></div></div>
    <div style="margin-top:10px"><button id="completeBtn">Mark delivered and send feedback</button></div></section>`;
}

function packSection(ev) {
  return `<section class="card"><h2>Approval pack and next year</h2>
    <div class="row"><a class="btn secondary" id="packLink" href="${withSession(`/api/events/${ev.id}/approval-pack.pdf`)}" target="_blank">Download approval pack (PDF)</a>
      <span class="muted">3 quotes, chosen option, invoice summary, restaurant details, final headcount, sign-off lines.</span></div>
    ${ev.status === "completed" ? `<h3 style="margin-top:14px">Same as last year</h3><p class="muted">Start next year's event from this booking.</p>
      <div class="row"><input id="cloneDate" type="datetime-local"><input id="cloneCount" type="number" value="${ev.headcount}" style="width:100px"> people <button id="cloneBtn">Create from this event</button></div>` : ""}</section>`;
}

// ---------------- Interactions ----------------
function bindEvent(ev, chosen, voteLink) {
  const msg = $("#msg");
  const act = async (fn) => { try { await fn(); } catch (e) { showError(msg, e); window.scrollTo(0, 0); } };
  const reload = () => renderEvent(ev.id);

  $("#copy")?.addEventListener("click", () => { navigator.clipboard?.writeText(voteLink); $("#copy").textContent = "Copied"; });
  $("#requote")?.addEventListener("click", () => act(async () => { await api(`/api/events/${ev.id}/requote`, { method: "POST" }); reload(); }));
  document.querySelectorAll("[data-rebook]").forEach((b) => b.addEventListener("click", () => act(async () => { await api(`/api/events/${ev.id}/rebook`, { method: "POST", body: { quoteId: b.dataset.rebook } }); reload(); })));
  $("#freshQuotes")?.addEventListener("click", () => act(async () => { await api(`/api/events/${ev.id}/requote`, { method: "POST" }); reload(); }));
  $("#releaseNoReply")?.addEventListener("click", () => act(async () => { await api(`/api/events/${ev.id}/release-noreply`, { method: "POST" }); reload(); }));
  document.querySelectorAll("[data-save]").forEach((b) => b.addEventListener("click", () => act(async () => { await api("/api/my-restaurants", { method: "POST", body: { restaurantId: b.dataset.save } }); reload(); })));
  document.querySelectorAll("[data-save-with-phone]").forEach((b) => b.addEventListener("click", () => act(async () => {
    const rid = b.dataset.saveWithPhone;
    await api("/api/my-restaurants", { method: "POST", body: { restaurantId: rid, phone: document.querySelector(`[data-save-phone="${rid}"]`).value } }); reload();
  })));
  if ($("#pkgList")) loadPackages(ev, act, reload);
  if ($("#customSection")) bindCustom(ev, chosen, act, reload);
  document.querySelectorAll("[data-choose]").forEach((b) => b.addEventListener("click", () => act(async () => { await api(`/api/events/${ev.id}/choose`, { method: "POST", body: { quoteId: b.dataset.choose } }); reload(); })));
  $("#lockBtn")?.addEventListener("click", () => act(async () => {
    await api(`/api/events/${ev.id}/lock`, { method: "POST", body: { acceptTerms: $("#accept").checked, receiverName: $("#rcvName").value, receiverPhone: $("#rcvPhone").value, gateNote: $("#gate").value } });
    reload();
  }));
  $("#changeBtn")?.addEventListener("click", () => act(async () => {
    const r = await api(`/api/events/${ev.id}/headcount`, { method: "POST", body: { headcount: Number($("#newCount").value) } });
    if (r.pending) { await reload(); $("#msg").innerHTML = `<div class="notice">${esc(r.reason)} Sent to the restaurant for approval.</div>`; } else reload();
  }));
  if ($("#cancelCharge")) {
    const slab = ev.slabs.find((s) => (new Date(ev.brief.eventTime) - Date.now()) / 3600000 >= s.minHours);
    $("#cancelCharge").textContent = `${inr(Math.round(ev.payment.foodTotal * slab.charge))} (${slab.label})`;
    api(`/api/events/${ev.id}/labels`).then((l) => { $("#labels").textContent = `${l.total} RSVP(s): ${l.counts.veg} veg, ${l.counts.nonveg} non-veg, ${l.counts.jain} Jain, ${l.counts.vegan} vegan${l.allergies.length ? `; allergies: ${l.allergies.map((a) => `${a.name} (${a.allergy})`).join(", ")}` : ""}`; });
  }
  $("#cancelBtn")?.addEventListener("click", () => act(async () => { if (!confirm("Cancel this booking? The charge shown applies.")) return; await api(`/api/events/${ev.id}/cancel`, { method: "POST" }); reload(); }));
  $("#completeBtn")?.addEventListener("click", () => act(async () => {
    await api(`/api/events/${ev.id}/complete`, { method: "POST", body: { quantity: $("#r_quantity").value, temperature: $("#r_temperature").value, timing: $("#r_timing").value, comment: $("#r_comment").value } });
    reload();
  }));
  $("#cloneBtn")?.addEventListener("click", () => act(async () => {
    if (!$("#cloneDate").value) throw new Error("Pick the date and time of next year's event.");
    const e = await api(`/api/events/${ev.id}/clone`, { method: "POST", body: { eventTime: new Date($("#cloneDate").value).toISOString(), headcount: Number($("#cloneCount").value) } });
    navigate(`/events/${e.id}`);
  }));
  $("#prepTasting")?.addEventListener("click", () => act(() => orderFlow(ev, "tasting", $("#tastingBox"))));
  $("#prepTopup")?.addEventListener("click", () => act(() => orderFlow(ev, "topup", $("#topupBox"), Number($("#extra").value))));
  document.querySelectorAll("[data-track]").forEach((b) => b.addEventListener("click", () => startTracking(ev, b.dataset.track, $("#trackBox"))));
}

// Prepare (cart) → confirm → place → pay (UPI) → track.
async function orderFlow(ev, kind, box, extraPeople) {
  box.innerHTML = `<p class="muted">Building the cart on Swiggy…</p>`;
  const p = await api(`/api/events/${ev.id}/order/prepare`, { method: "POST", body: { kind, extraPeople } });
  const c = p.cart;
  box.innerHTML = `<div class="card" style="margin-top:10px;background:var(--light)"><h3>Confirm this Swiggy order</h3>
    <div class="muted">${esc(c.restaurant.name)} · delivers to your selected address</div>
    <table>${c.items.map((i) => `<tr><td>${i.quantity} × ${esc(i.name)}</td><td class="num">${inr(i.total)}</td></tr>`).join("")}
      <tr><td>Delivery</td><td class="num">${inr(c.pricing.delivery_charge)}</td></tr><tr><td>Taxes and charges</td><td class="num">${inr(c.pricing.taxes_and_charges)}</td></tr>
      <tr><td><b>To pay</b></td><td class="num"><b>${inr(c.pricing.to_pay)}</b></td></tr></table>
    ${p.note ? `<div class="notice">${esc(p.note)}</div>` : ""}
    <div class="row" style="margin-top:8px"><label style="color:var(--dark)"><input type="radio" name="pay_${kind}" value="UPI" checked> UPI (scan QR)</label><label style="color:var(--dark)"><input type="radio" name="pay_${kind}" value="Cash"> Cash on delivery (if available)</label></div>
    <p class="muted">Placing an order can't be undone here. To cancel, use the Swiggy app.</p>
    <button id="place_${kind}">Place order for ${inr(c.pricing.to_pay)}</button></div>`;
  $(`#place_${kind}`).onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = "Placing…";
    try {
      const pm = document.querySelector(`input[name=pay_${kind}]:checked`).value;
      const o = await api(`/api/events/${ev.id}/order/place`, { method: "POST", body: { token: p.token, paymentMethod: pm } });
      if (o.status === "PENDING_PAYMENT") return payFlow(ev, o, box);
      box.innerHTML = `<div class="ok">Order ${esc(o.orderId)} placed (${esc(o.status)}).</div>`;
      startTracking(ev, o.orderId, box, true);
    } catch (err) { showError(box, err); }
  };
}

async function payFlow(ev, o, box) {
  box.innerHTML = `<div class="card" style="margin-top:10px"><h3>Pay ${inr(o.amount)} by UPI</h3>
    <div class="row"><img class="qr" alt="UPI QR code" src="/api/qr?text=${encodeURIComponent(o.upiIntentUrl)}">
    <div><p>Scan with any UPI app. The order is placed only after payment succeeds.</p>
      <a class="btn secondary" href="${esc(o.upiIntentUrl)}">Open UPI app</a>
      ${STATUS.mode === "demo" ? `<p><button class="secondary" id="demoPay">I've paid (demo)</button> <span class="demo-tag">demo only</span></p>` : ""}
      <p class="muted" id="payStatus">Waiting for payment… (checked every 10 seconds)</p></div></div></div>`;
  const check = async () => {
    const s = await api(`/api/events/${ev.id}/order/${o.orderId}/payment`, { method: "POST" });
    if (s.orderStatus === "CONFIRMED") { clearInterval(t); box.innerHTML = `<div class="ok">Payment received. Order ${esc(o.orderId)} confirmed.</div>`; startTracking(ev, o.orderId, box, true); }
    else if (s.orderStatus === "PAYMENT_FAILED") { clearInterval(t); box.innerHTML = `<div class="error">Payment failed. Nothing was ordered.</div>`; }
  };
  const t = setInterval(() => check().catch(() => {}), o.pollMs || 10000);
  $("#demoPay")?.addEventListener("click", async () => { await api(`/api/demo/pay/${o.paasId}`, { method: "POST" }); $("#payStatus").textContent = "Payment marked as done. Checking…"; check(); });
}

function startTracking(ev, orderId, box, append) {
  clearInterval(trackTimer);
  const el = document.createElement("div");
  el.className = "card"; el.style.marginTop = "10px";
  if (append) box.appendChild(el); else { box.innerHTML = ""; box.appendChild(el); }
  const tick = async () => {
    try {
      const t = await api(`/api/events/${ev.id}/order/${orderId}/track`);
      const o = (t.orders || [])[0];
      if (!o) { el.innerHTML = `<p class="muted">No active tracking for ${esc(orderId)}.</p>`; return; }
      el.innerHTML = `<h3>Tracking ${esc(o.orderId)} <span class="live-tag">Swiggy MCP</span></h3><div class="row" style="justify-content:space-between"><b data-track-status>${esc(o.orderStatus)}</b><span class="muted">${esc(o.etaText || "")}</span></div>
        <div class="progress"><div style="width:${o.progressPercentage ?? 0}%"></div></div><p class="muted">Updates every 10 seconds, as Swiggy asks.</p>`;
      if (o.orderStatus === "DELIVERED") clearInterval(trackTimer);
    } catch (e) { showError(el, e); clearInterval(trackTimer); }
  };
  tick();
  trackTimer = setInterval(tick, 10000);
}


// ---------------- Build your own package ----------------
async function loadPackages(ev, act, reload) {
  let list;
  try { list = await api(`/api/events/${ev.id}/packages`); } catch (e) { return showError($("#pkgList"), e); }
  if (!list.length) { $("#pkgList").innerHTML = `<p class="muted">No restaurant near the venue offers packages yet.</p>`; return; }
  $("#pkgList").innerHTML = list.map((x, i) => `<div class="pkg ${x.fit.ok ? "" : "unavailable"}" data-pkg="${i}">
    <div class="row" style="justify-content:space-between"><b>${esc(x.package.name)}</b>${x.package.vegOnly ? `<span class="badge green">${dot(true)}Veg only</span>` : ""}</div>
    <div class="row" style="gap:6px"><span class="muted">${esc(x.restaurantName)}</span> ${ratingChip(x.rating)} ${fssaiBadge(x.fssai)}</div>
    <div class="muted">${x.package.slots.map((s) => `Pick ${s.pick} ${esc(s.name.toLowerCase())} from ${s.dishes.length}`).join(" · ")}</div>
    <div><span class="price" style="font-size:22px">${inr(x.preview.allInPerHead)}</span> <span class="muted">per head all-in · ${inr(x.package.pricePerHead)} food</span></div>
    ${x.preview.withinBudget ? "" : '<span class="badge red">Over budget</span>'}
    ${x.fit.ok ? `<button class="secondary small" data-open-pkg="${i}">Pick dishes</button>` : `<div class="muted">Not available: ${esc(x.fit.reasons.join(", "))}</div>`}</div>`).join("");
  document.querySelectorAll("[data-open-pkg]").forEach((b) => b.onclick = () => openBuilder(ev, list[Number(b.dataset.openPkg)], act, reload));
}

function openBuilder(ev, x, act, reload) {
  const pkg = x.package;
  const box = $("#pkgEditor");
  box.innerHTML = `<div class="card" style="margin-top:14px;background:#fffaf5;box-shadow:none;border:1px solid #f7dcc4" id="builderBox">
    <div class="row" style="justify-content:space-between"><h3 style="margin:0">${esc(pkg.name)} · ${esc(x.restaurantName)}</h3><button class="ghost small" id="closeBuilder">Close</button></div>
    ${pkg.vegOnly && ev.brief.nonVegCount ? `<div class="notice">This is a veg-only package, so all ${ev.headcount} people get the veg menu.</div>` : ""}
    ${pkg.slots.map((sl, i) => `<div class="slot" data-slot="${i}"><div class="slot-head"><b>${esc(sl.name)}</b><span class="badge" data-count="${i}">0 of ${sl.pick} picked</span></div>
      ${sl.dishes.map((d) => `<label class="pick"><input type="${sl.pick === 1 ? "radio" : "checkbox"}" name="slot_${i}" value="${esc(d.id)}">${dot(d.isVeg)}${esc(d.name)}${d.isBestseller ? ' <span class="bestseller">★ Bestseller</span>' : ""}<span class="mp">menu ${inr(d.menuPrice)}</span></label>`).join("")}</div>`).join("")}
    <div class="sticky-sum"><div><b style="font-size:18px">${inr(x.preview.allInPerHead)}</b> <span class="muted">per head all-in · total ${inr(x.preview.total)}</span><div class="muted" id="pickState">Pick your dishes</div></div>
      <div class="row" style="margin-left:auto">${replaceSelect(ev, "pkgReplace")}<button id="addPkg" disabled>Add to comparison</button></div></div>
    <div id="pkgMsg"></div></div>`;
  box.scrollIntoView({ behavior: "smooth", block: "start" });
  const update = () => {
    let complete = true;
    pkg.slots.forEach((sl, i) => {
      const inputs = [...box.querySelectorAll(`input[name=slot_${i}]`)];
      const n = inputs.filter((x) => x.checked).length;
      if (sl.pick > 1) inputs.forEach((x) => { x.disabled = !x.checked && n >= sl.pick; });
      box.querySelector(`[data-count="${i}"]`).textContent = `${n} of ${sl.pick} picked`;
      box.querySelector(`[data-slot="${i}"]`).classList.toggle("done", n === sl.pick);
      if (n !== sl.pick) complete = false;
    });
    $("#addPkg").disabled = !complete;
    $("#pickState").textContent = complete ? "All courses picked" : "Pick a dish for every course";
  };
  box.querySelectorAll("input[type=radio], input[type=checkbox]").forEach((i) => i.onchange = update);
  $("#closeBuilder").onclick = () => { box.innerHTML = ""; };
  $("#addPkg").onclick = () => act(async () => {
    const picks = Object.fromEntries(pkg.slots.map((sl, i) => [i, [...box.querySelectorAll(`input[name=slot_${i}]:checked`)].map((x) => x.value)]));
    const replaceQuoteId = $("#pkgReplace")?.value || undefined;
    if (ev.quotes.length >= 3 && !replaceQuoteId) throw new Error("You already have 3 options. Pick which one to replace.");
    await api(`/api/events/${ev.id}/package-option`, { method: "POST", body: { restaurantId: x.restaurantId, packageId: pkg.id, picks, replaceQuoteId } });
    await reload();
    $("#msg").innerHTML = `<div class="ok">Package added to the comparison.</div>`;
  });
  update();
}

// ---------------- Custom quote and call requests ----------------
async function bindCustom(ev, chosen, act, reload) {
  const open = await api(`/api/events/${ev.id}/restaurants`).catch(() => []);
  const opts = (list) => `<option value="">Pick a restaurant</option>` + list.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("");
  if ($("#crRest")) $("#crRest").innerHTML = open.length ? opts(open) : `<option value="">No restaurant can take this event</option>`;
  const callList = [...open];
  (chosen?.parts || []).forEach((p) => { if (!callList.some((r) => r.id === p.restaurantId)) callList.push({ id: p.restaurantId, name: p.restaurantName }); });
  $("#callRest").innerHTML = opts(callList);
  if (chosen && ["locked", "confirmed", "needs_rebook"].includes(ev.status)) $("#callRest").value = chosen.parts[0].restaurantId;
  $("#crSend")?.addEventListener("click", () => act(async () => {
    if (!$("#crRest").value) throw new Error("Pick a restaurant for the custom quote.");
    await api(`/api/events/${ev.id}/custom-requests`, { method: "POST", body: { restaurantId: $("#crRest").value, message: $("#crMsg").value } });
    await reload(); $("#msg").innerHTML = `<div class="ok">Request sent. You'll get a notification when the restaurant replies.</div>`;
  }));
  document.querySelectorAll("[data-add-custom]").forEach((b) => b.addEventListener("click", () => act(async () => {
    const id = b.dataset.addCustom; const replaceQuoteId = $(`#crReplace_${id}`)?.value || undefined;
    if (ev.quotes.length >= 3 && !replaceQuoteId) throw new Error("You already have 3 options. Pick which one to replace.");
    await api(`/api/events/${ev.id}/custom-requests/${id}/add`, { method: "POST", body: { replaceQuoteId } }); reload();
  })));
  $("#callBtn").addEventListener("click", () => act(async () => {
    if (!$("#callRest").value) throw new Error("Pick the restaurant you want a call from.");
    await api(`/api/events/${ev.id}/call-request`, { method: "POST", body: { restaurantId: $("#callRest").value, name: $("#callName").value, phone: $("#callPhone").value, topic: $("#callTopic").value } });
    await reload(); $("#msg").innerHTML = `<div class="ok">Call requested. The restaurant has your number.</div>`;
  }));
}
