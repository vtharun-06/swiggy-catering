// Committee app: create an event, compare quotes, vote, lock, manage, and wrap up.
import { api, inr, when, time, esc, $, showError, statusBadge, renderHeader } from "/common.js";

const app = $("#app");
let STATUS = {};
let trackTimer = null;

window.addEventListener("hashchange", route);
(async () => { STATUS = await renderHeader("committee"); route(); })();

function route() {
  clearInterval(trackTimer);
  const m = location.hash.match(/^#\/event\/(\w+)/);
  if (m) return renderEvent(m[1]);
  renderHome();
}

// ---------------- Home: new event + list ----------------
async function renderHome() {
  app.innerHTML = `
    <h1>Book food for your event</h1>
    <p class="muted">Fill in the event details. You'll get 3 comparable quotes from Swiggy restaurants near the venue. Fields marked * are required.</p>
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
      <div class="row">
        <div><label for="address">Deliver to (your saved Swiggy address) *</label><select id="address"><option>Loading…</option></select></div>
        <div style="align-self:flex-end"><button id="create">Get 3 quotes</button></div>
      </div>
      <div id="preview"></div>
    </div>
    <div class="card"><h2>Your events</h2><div id="events" class="muted">Loading…</div></div>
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
      budgetPerHead: $("#f_budget").value, venue: $("#f_venue").value, specialRequests: $("#f_special").value,
    };
    if (!$("#address").value) return showError($("#preview"), new Error("Pick a delivery address. Add one in the Swiggy app if the list is empty."));
    ev.target.disabled = true; ev.target.textContent = "Finding restaurants…";
    try {
      const e = await api("/api/events", { method: "POST", body: { form, addressId: $("#address").value } });
      location.hash = `#/event/${e.id}`;
    } catch (e) {
      for (const [k, msg] of Object.entries(e.fields || {})) { const el = document.querySelector(`[data-err="${k}"]`); if (el) el.textContent = msg; }
      showError($("#preview"), e); ev.target.disabled = false; ev.target.textContent = "Get 3 quotes";
    }
  };

  api("/api/events").then((list) => {
    $("#events").innerHTML = list.length ? list.map((e) => `<div class="list-item"><div><a href="#/event/${e.id}"><b>${esc(e.brief.name)}</b></a> <span class="muted">${esc(e.id)}</span><div class="muted">${when(e.brief.eventTime)} · ${e.headcount} people · ${esc(e.brief.venue || "")}</div></div>${statusBadge(e.status)}</div>`).join("") : "No events yet.";
  });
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
  const voteLink = `${location.origin}/vote.html?e=${ev.id}`;

  app.innerHTML = `
    <a href="#/" class="muted">← All events</a>
    <div class="row" style="justify-content:space-between;margin-top:8px"><div><h1>${esc(ev.brief.name)}</h1>
      <div class="muted">${esc(ev.id)} · ${when(ev.brief.eventTime)} · ${ev.headcount} people (veg ${ev.brief.vegCount}, Jain ${ev.brief.jainCount}, vegan ${ev.brief.veganCount}) · ${esc(ev.brief.venue || "")} · budget ${inr(ev.brief.budgetPerHead)} per head</div>${ev.brief.specialRequests ? `<div class="notice" id="specialReq" style="margin-top:6px"><b>Special requests:</b> ${esc(ev.brief.specialRequests)}</div>` : ""}</div>
      ${statusBadge(ev.status)}</div>
    ${stepper(ev.status)}
    <div id="msg"></div>
    ${ev.status === "needs_rebook" ? `<div class="error"><b>The restaurant ${ev.cancellation?.by === "restaurant" ? "cancelled" : "declined"}.</b> You get a full refund (simulated)${ev.cancellation?.by === "restaurant" ? ` and the restaurant pays a ${inr(ev.cancellation.charge)} charge` : ""}. <button id="rebook">Rebook on the next option</button></div>` : ""}
    ${ev.status === "no_quotes" ? `<div class="error">No restaurant could quote for this event. ${ev.excluded.map((x) => `${esc(x.restaurant.name)}: ${esc(x.reasons.join(", "))}`).join("; ")}</div>` : ""}

    <section class="card"><div class="row" style="justify-content:space-between"><h2>Compare quotes</h2>
      ${locked ? "" : `<button class="secondary" id="requote">Refresh quotes</button>`}</div>
      <p class="muted">Restaurants, dishes and menu prices come live from Swiggy <span class="live-tag">Swiggy MCP</span>. The event price is each restaurant's bulk discount <span class="demo-tag">demo value</span>. All prices include packing, 5% GST, and delivery in waves. Event fee: ₹0 (waived for student committees).</p>
      <div class="grid g3">${ev.quotes.map((q) => quoteCard(q, ev, tally[q.id], locked)).join("")}</div>
      ${ev.excluded?.length ? `<details style="margin-top:12px"><summary class="muted">${ev.excluded.length} restaurant(s) could not quote</summary><ul class="muted">${ev.excluded.map((x) => `<li>${esc(x.restaurant.name)}: ${esc(x.reasons.join(", "))}</li>`).join("")}</ul></details>` : ""}
    </section>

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
    ${["confirmed", "completed", "locked", "cancelled"].includes(ev.status) ? packSection(ev) : ""}
    ${ev.orders.length ? `<section class="card"><h2>Swiggy orders for this event</h2>${ev.orders.map((o) => `<div class="list-item"><div><b>${o.kind === "topup" ? "Same-day top-up" : "Tasting"}</b> · ${esc(o.orderId)} · ${esc(o.restaurantName)} · ${inr(o.amount)} · ${esc(o.paymentMethod)}</div><div><span class="badge" data-order-status="${esc(o.orderId)}">${esc(o.status)}</span> <button class="secondary" data-track="${esc(o.orderId)}">Track</button></div></div>`).join("")}<div id="trackBox"></div></section>` : ""}

    <section class="card"><h2>Activity</h2>${(ev.timeline || []).slice().reverse().map((t) => `<div class="muted">${when(t.at)} · ${esc(t.text)}</div>`).join("")}</section>`;

  bindEvent(ev, chosen, voteLink);
}

function quoteCard(q, ev, votes, locked) {
  const isChosen = q.id === ev.chosenQuoteId;
  return `<div class="quote ${isChosen ? "chosen" : ""}" data-quote="${q.id}">
    <div class="row" style="justify-content:space-between"><b>${esc(q.label)}</b>${q.withinBudget ? '<span class="badge green">Within budget</span>' : '<span class="badge red">Over budget</span>'}</div>
    <div class="price">${inr(q.allInPerHead)} <small>per head, all-in</small></div>
    <div class="muted">Total ${inr(q.total)} for ${ev.headcount} people · ${q.parts.length} restaurant${q.parts.length > 1 ? "s" : ""}</div>
    ${q.parts.map((p) => `<div style="border-top:1px solid var(--line);padding-top:8px">
      <b>${esc(p.restaurantName)}</b> <span class="muted">★ ${p.rating ?? "-"} · ${esc(p.area || "")}</span>${p.optedIn ? "" : ' <span class="demo-tag">not opted in yet</span>'}
      <div class="muted">${p.heads} people (${p.vegHeads} veg, ${p.nonVegHeads} non-veg)</div>
      <div>Veg: ${esc(p.vegPlate.items.map((i) => i.name).join(" + "))} · <s class="muted">${inr(p.vegPlate.retail)}</s> <b>${inr(p.vegPlate.eventPrice)}</b></div>
      ${p.nonVegPlate && p.nonVegHeads ? `<div>Non-veg: ${esc(p.nonVegPlate.items.map((i) => i.name).join(" + "))} · <s class="muted">${inr(p.nonVegPlate.retail)}</s> <b>${inr(p.nonVegPlate.eventPrice)}</b></div>` : ""}
    </div>`).join("")}
    <details><summary class="muted">Price breakdown</summary><table>
      <tr><td>Food at event price</td><td class="num">${inr(q.foodTotal)}</td></tr><tr><td>GST on food (5%)</td><td class="num">${inr(q.gst)}</td></tr>
      <tr><td>Packing</td><td class="num">${inr(q.packaging)}</td></tr><tr><td>Delivery in 3 waves (${q.riders} rider trips)</td><td class="num">${inr(q.delivery)}</td></tr>
      <tr><td>Event fee (waived for student committees)</td><td class="num">${inr(q.fee)}</td></tr><tr><td><b>Total</b></td><td class="num"><b>${inr(q.total)}</b></td></tr></table>
      <p class="muted">Same food at menu prices: ${inr(q.retailFoodTotal)}</p></details>
    <div class="muted">${votes} vote(s)</div>
    ${locked ? (isChosen ? '<span class="badge orange">Booked</span>' : "") : `<button data-choose="${q.id}" ${isChosen ? "disabled" : ""}>${isChosen ? "Chosen" : "Choose this option"}</button>`}
  </div>`;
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
  const rsvpLink = `${location.origin}/rsvp.html?e=${ev.id}`;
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
    <div class="row"><a class="btn secondary" id="packLink" href="/api/events/${ev.id}/approval-pack.pdf" target="_blank">Download approval pack (PDF)</a>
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
  $("#rebook")?.addEventListener("click", () => act(async () => { await api(`/api/events/${ev.id}/rebook`, { method: "POST" }); reload(); }));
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
    location.hash = `#/event/${e.id}`;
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
