import { api, inr, when, time, esc, $, showError, statusBadge, renderHeader, dot, fssaiBadge } from "/js/common.js";
// Routes: /restaurants, /restaurants/:rid and /restaurants/:rid/:tab
const TABS = ["inbox", "requests", "packages", "calendar", "payments", "feedback", "leads", "settings"];
const [, , pathRid, pathTab] = location.pathname.split("/").map(decodeURIComponent);
let rid = null, tab = TABS.includes(pathTab) ? pathTab : "inbox";
const syncUrl = () => { if (rid) history.replaceState(null, "", `/restaurants/${encodeURIComponent(rid)}${tab === "inbox" ? "" : "/" + tab}${location.search}`); };
const st = await renderHeader("restaurant", { audience: () => rid });
const view = $("#view"), msg = $("#msg");
const act = async (fn) => { msg.innerHTML = ""; try { await fn(); } catch (e) { showError(msg, e); } };

const list = await api("/api/restaurants");
$("#rest").innerHTML = list.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}${r.optedIn ? "" : " (not opted in)"}</option>`).join("");
rid = (list.some((r) => r.id === pathRid) && pathRid) || list[0]?.id;
syncUrl();
if (rid) $("#rest").value = rid;
$("#rest").onchange = () => { rid = $("#rest").value; syncUrl(); st.bell?.refresh(); render(); };
st.bell?.refresh();
document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
document.querySelectorAll("#tabs button").forEach((b) => b.onclick = () => { tab = b.dataset.tab; syncUrl(); document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("active", x === b)); render(); });
render();

async function render() {
  msg.innerHTML = "";
  if (!rid) { view.innerHTML = `<div class="card">No restaurants yet. Create an event first so restaurants appear here.</div>`; return; }
  try { await ({ inbox, requests, packages, calendar, payments, feedback, leads, settings })[tab](); } catch (e) { showError(view, e); }
}

async function inbox() {
  const items = await api(`/api/restaurants/${rid}/inbox`);
  if (!items.length) { view.innerHTML = `<div class="card">No event bookings yet.</div>`; return; }
  view.innerHTML = items.map((e) => `<div class="card" data-event="${esc(e.eventId)}">
    <div class="row" style="justify-content:space-between"><div><h2>${esc(e.name)} <span class="muted">${esc(e.eventId)}</span></h2>
      <div class="muted">${when(e.eventTime)} · ${esc(e.venue || "")} · committee budget ${inr(e.budgetPerHead)} per head</div>${e.specialRequests ? `<div class="notice" data-special style="margin-top:6px"><b>Special requests:</b> ${esc(e.specialRequests)}</div>` : ""}${e.campusRules ? `<div class="notice purple" data-campus style="margin-top:6px"><b>Campus rules:</b> ${esc(e.campusRules)}</div>` : ""}</div>
      <div>${statusBadge(e.status)} <span class="badge ${e.response === "accepted" ? "green" : e.response === "pending" ? "orange" : "red"}" data-response>${esc(e.response)}</span></div></div>
    <div class="grid g2" style="margin-top:10px">
      <div><h3>Your share</h3><div class="kv">
        <div>People</div><div><b>${e.heads}</b> (${e.vegHeads} veg, ${e.nonVegHeads} non-veg; event has ${e.jain} Jain, ${e.vegan} vegan)</div>
        ${e.packageName ? `<div>Package</div><div data-package><b>${esc(e.packageName)}</b> at ${inr(e.vegPlate.eventPrice)} per head: ${e.packageSlots.map((s) => `${esc(s.slot)}: ${s.dishes.map((d) => dot(d.isVeg) + esc(d.name)).join(", ")}`).join("; ")}</div>`
          : e.customMenu ? `<div>Custom menu</div><div>${esc(e.customMenu.join(", "))} at ${inr(e.vegPlate.eventPrice)} per head</div>`
          : `<div>Veg plate</div><div>${esc(e.vegPlate.items.map((i) => i.name).join(" + "))} at ${inr(e.vegPlate.eventPrice)}</div>
        ${e.nonVegPlate && e.nonVegHeads ? `<div>Non-veg plate</div><div>${esc(e.nonVegPlate.items.map((i) => i.name).join(" + "))} at ${inr(e.nonVegPlate.eventPrice)}</div>` : ""}`}
        <div>Food value</div><div>${inr(e.food)}</div><div>Your payout (after 10%)</div><div><b>${inr(e.payout)}</b>, advance ${inr(e.advance)} on accepting</div>
      </div></div>
      <div><h3>Event card</h3><div class="kv">
        <div>Ready by</div><div>${time(e.plan.readyBy)}</div><div>Eat by</div><div>${time(e.plan.eatBy)}</div>
        <div>Waves</div><div>${e.plan.waves.map((w) => `${w.meals} by ${time(w.arriveBy)}`).join(" · ")}</div>
        <div>Receiver</div><div>${esc(e.receiver?.name || "-")} · ${esc(e.receiver?.phone || "")}</div><div>Gate note</div><div>${esc(e.receiver?.gateNote || "-")}</div>
        <div>Box labels</div><div>${e.labels.total ? `${e.labels.counts.veg} veg, ${e.labels.counts.nonveg} non-veg, ${e.labels.counts.jain} Jain, ${e.labels.counts.vegan} vegan${e.labels.allergies.length ? `; allergies: ${e.labels.allergies.map((a) => esc(a.name + " (" + a.allergy + ")")).join(", ")}` : ""}` : "No RSVPs yet"}</div>
      </div></div></div>
    ${e.pendingChanges.map((c) => `<div class="notice">Headcount change requested: ${c.from} → ${c.to} (more than ±10%). <button data-change="${c.id}" data-approve="1">Approve</button> <button class="secondary" data-change="${c.id}" data-approve="0">Reject</button></div>`).join("")}
    ${e.response === "pending" && e.status === "locked" ? `<div class="row" style="margin-top:10px"><button data-respond="accept">Accept booking</button><button class="secondary" data-respond="decline">Decline</button><span class="muted">Reply by ${when(e.respondBy)} or the request moves to the next restaurant.</span></div>` : ""}
    ${e.response === "accepted" && ["confirmed", "locked"].includes(e.status) ? `<div class="row" style="margin-top:10px"><button class="danger" data-cancel>Cancel booking</button><span class="muted">If you cancel, you pay the same charge a committee would, and Swiggy rebooks.</span></div>` : ""}
    ${e.cancellation ? `<div class="error">Cancelled by ${esc(e.cancellation.by)}: charge ${inr(e.cancellation.charge)} (${esc(e.cancellation.label)}).</div>` : ""}
  </div>`).join("");
  view.querySelectorAll("[data-respond]").forEach((b) => b.onclick = () => act(async () => { await api(`/api/restaurants/${rid}/events/${b.closest("[data-event]").dataset.event}/respond`, { method: "POST", body: { action: b.dataset.respond } }); render(); }));
  view.querySelectorAll("[data-cancel]").forEach((b) => b.onclick = () => act(async () => { if (!confirm("Cancel this booking? You pay the cancellation charge.")) return; await api(`/api/restaurants/${rid}/events/${b.closest("[data-event]").dataset.event}/cancel`, { method: "POST" }); render(); }));
  view.querySelectorAll("[data-change]").forEach((b) => b.onclick = () => act(async () => { await api(`/api/restaurants/${rid}/events/${b.closest("[data-event]").dataset.event}/changes/${b.dataset.change}`, { method: "POST", body: { approve: b.dataset.approve === "1" } }); render(); }));
}

async function requests() {
  const list = await api(`/api/restaurants/${rid}/requests`);
  if (!list.length) { view.innerHTML = `<div class="card">No custom quote or call requests yet.</div>`; return; }
  view.innerHTML = list.map((x) => {
    const r = x.request;
    const head = `<div class="row" style="justify-content:space-between"><div><h3 style="margin:0">${esc(x.name)} <span class="muted">${esc(x.eventId)}</span></h3><div class="muted">${when(x.eventTime)} · ${x.headcount} people (${x.vegCount} veg) · budget ${inr(x.budgetPerHead)} per head all-in · ${esc(x.venue || "")}</div>${x.campusRules ? `<div class="muted"><b>Campus rules:</b> ${esc(x.campusRules)}</div>` : ""}</div>`;
    if (x.type === "call") return `<div class="card" data-callreq="${esc(r.id)}">${head}<span class="badge ${r.status === "done" ? "green" : "orange"}">${r.status === "done" ? "Called" : "Call back"}</span></div>
      <p style="margin:8px 0 0"><b>${esc(r.name)}</b> asked for a call: <a href="tel:+91${esc(r.phone)}">${esc(r.phone)}</a>${r.topic ? ` · ${esc(r.topic)}` : ""}</p>
      ${r.status === "done" ? "" : `<button class="secondary small" data-called="${esc(r.id)}" data-eid="${esc(x.eventId)}" style="margin-top:8px">Mark as called</button>`}</div>`;
    const stx = { pending: ["Reply needed", "orange"], replied: ["Quote sent", "green"], declined: ["Declined", "red"], added: ["Added by committee", "purple"] }[r.status];
    return `<div class="card" data-custom="${esc(r.id)}">${head}<span class="badge ${stx[1]}">${stx[0]}</span></div>
      <div class="notice" style="margin-top:8px"><b>Custom quote request:</b> "${esc(r.message)}"</div>
      ${r.status === "pending" && ["quoted", "voting", "chosen", "no_quotes"].includes(x.status) ? `<div class="grid g3">
        <div class="field"><label>Price per head, food only (₹)</label><input type="number" min="50" max="2000" step="1" data-f="price"></div>
        <div class="field" style="grid-column:span 2"><label>Dishes (one per line or comma separated)</label><textarea data-f="menu" maxlength="600"></textarea></div>
        <div class="field" style="grid-column:1/-1"><label>Note to the committee (optional)</label><input data-f="note" maxlength="200"></div></div>
        <div class="row"><button data-reply="${esc(r.id)}" data-eid="${esc(x.eventId)}">Send quote</button><button class="secondary" data-decline="${esc(r.id)}" data-eid="${esc(x.eventId)}">Can't do it</button><span class="muted">Swiggy adds packing, GST and delivery for the committee. Your payout is the food price minus 10%.</span></div>` : ""}
      ${r.reply?.pricePerHead ? `<p class="muted">You quoted ${inr(r.reply.pricePerHead)} per head: ${esc(r.reply.menu)}</p>` : ""}</div>`;
  }).join("");
  view.querySelectorAll("[data-called]").forEach((b) => b.onclick = () => act(async () => { await api(`/api/restaurants/${rid}/calls/${b.dataset.eid}/${b.dataset.called}/done`, { method: "POST" }); render(); }));
  view.querySelectorAll("[data-reply]").forEach((b) => b.onclick = () => act(async () => {
    const c = b.closest("[data-custom]");
    await api(`/api/restaurants/${rid}/requests/${b.dataset.eid}/${b.dataset.reply}`, { method: "POST", body: { action: "reply", pricePerHead: Number(c.querySelector('[data-f="price"]').value), menu: c.querySelector('[data-f="menu"]').value, note: c.querySelector('[data-f="note"]').value } });
    render(); msg.innerHTML = `<div class="ok">Quote sent to the committee.</div>`;
  }));
  view.querySelectorAll("[data-decline]").forEach((b) => b.onclick = () => act(async () => {
    const c = b.closest("[data-custom]");
    await api(`/api/restaurants/${rid}/requests/${b.dataset.eid}/${b.dataset.decline}`, { method: "POST", body: { action: "decline", note: c.querySelector('[data-f="note"]').value } }); render();
  }));
}

async function packages() {
  const [{ packages: pk, fssai }, { items: menu }] = await Promise.all([api(`/api/restaurants/${rid}/packages`), api(`/api/restaurants/${rid}/menu`)]);
  const byId = new Map(menu.map((m) => [String(m.id), m]));
  view.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><div><h2 style="margin:0">Event packages</h2><p class="muted">Set the courses and the dishes guests can choose from, at one price per head. Committees pick dishes and compare your package with other quotes.</p></div>
      <div>${fssaiBadge(fssai) || '<span class="badge red">FSSAI not verified</span>'}</div></div>
    ${menu.length ? "" : `<div class="notice">Your menu isn't loaded yet. It appears after Swiggy shows you to a committee for an event.</div>`}
    <div id="pkgs">${pk.length ? pk.map((p) => `<div class="pkg" style="margin-bottom:10px" data-pkgrow="${esc(p.id)}"><div class="row" style="justify-content:space-between"><b>${esc(p.name)}</b><span><b>${inr(p.pricePerHead)}</b> <span class="muted">per head · min ${p.minHeadcount} people</span> ${p.vegOnly ? `<span class="badge green">${dot(true)}Veg only</span>` : ""}</span></div>
      ${p.slots.map((s) => `<div class="muted">Pick ${s.pick} ${esc(s.name)}: ${s.dishes.map((d) => dot(d.isVeg) + esc(d.name)).join(", ")}</div>`).join("")}
      <div class="row"><button class="secondary small" data-edit="${esc(p.id)}">Edit</button><button class="ghost small" data-del="${esc(p.id)}">Delete</button></div></div>`).join("") : "<p>No packages yet.</p>"}</div>
    ${menu.length ? `<button id="newPkg">New package</button>` : ""}<div id="pkgForm"></div></div>`;
  view.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => act(async () => { if (!confirm("Delete this package? Committees won't see it any more.")) return; await api(`/api/restaurants/${rid}/packages/${b.dataset.del}`, { method: "DELETE" }); render(); }));
  view.querySelectorAll("[data-edit]").forEach((b) => b.onclick = () => editor(pk.find((p) => p.id === b.dataset.edit)));
  $("#newPkg")?.addEventListener("click", () => editor(null));

  function editor(p) {
    const slots = p ? p.slots.map((s) => ({ name: s.name, pick: s.pick, dishIds: s.dishes.map((d) => d.id) })) : [{ name: "Main", pick: 1, dishIds: [] }];
    const box = $("#pkgForm");
    const f = { name: p?.name || "", price: p?.pricePerHead ?? "", min: p?.minHeadcount ?? 50, veg: !!p?.vegOnly };
    const keep = () => { if ($("#pName")) Object.assign(f, { name: $("#pName").value, price: $("#pPrice").value, min: $("#pMin").value, veg: $("#pVeg").checked }); };
    const draw = () => {
      box.innerHTML = `<div class="card" style="margin-top:14px;box-shadow:none;border:1px solid var(--line)" id="pkgEditorBox"><h3>${p ? "Edit package" : "New package"}</h3>
        <div class="grid g3"><div class="field"><label for="pName">Package name</label><input id="pName" maxlength="60" value="${esc(f.name)}" placeholder="Fest Dinner Classic"></div>
        <div class="field"><label for="pPrice">Price per head, food only (₹)</label><input id="pPrice" type="number" min="50" max="2000" step="1" value="${esc(f.price)}"></div>
        <div class="field"><label for="pMin">Minimum headcount</label><input id="pMin" type="number" min="20" max="2000" step="1" value="${esc(f.min)}"></div></div>
        <label style="color:var(--dark)"><input type="checkbox" id="pVeg" ${f.veg ? "checked" : ""} style="width:auto"> Veg-only package</label>
        <div id="slotRows" style="margin-top:10px">${slots.map((s, i) => `<div class="slot" data-slotrow="${i}"><div class="row"><input data-sname value="${esc(s.name)}" placeholder="Course, e.g. Dessert" maxlength="60" style="flex:1">
          <label style="margin:0">Guests pick</label><input data-spick type="number" min="1" step="1" value="${s.pick}" style="width:70px"><button class="ghost small" data-rmslot="${i}">Remove</button></div>
          <div class="muted" style="margin-top:6px">Dishes they can choose from:</div>
          ${menu.map((m) => `<label class="pick"><input type="checkbox" data-dish value="${esc(m.id)}" ${s.dishIds.map(String).includes(String(m.id)) ? "checked" : ""}>${dot(m.isVeg)}${esc(m.name)}<span class="mp">menu ${inr(m.price)}</span></label>`).join("")}</div>`).join("")}</div>
        <div class="row"><button class="secondary small" id="addSlot">Add a course</button></div>
        <div id="pkgErrors"></div>
        <div class="row" style="margin-top:10px"><button id="savePkg">Save package</button><button class="ghost" id="cancelPkg">Cancel</button></div></div>`;
      const read = () => [...box.querySelectorAll("[data-slotrow]")].map((row) => ({ name: row.querySelector("[data-sname]").value, pick: Number(row.querySelector("[data-spick]").value), dishIds: [...row.querySelectorAll("[data-dish]:checked")].map((x) => x.value) }));
      box.querySelector("#addSlot").onclick = () => { keep(); slots.splice(0, slots.length, ...read(), { name: "", pick: 1, dishIds: [] }); draw(); };
      box.querySelectorAll("[data-rmslot]").forEach((b) => b.onclick = () => { keep(); const cur = read(); cur.splice(Number(b.dataset.rmslot), 1); slots.splice(0, slots.length, ...cur); draw(); });
      box.querySelector("#cancelPkg").onclick = () => { box.innerHTML = ""; };
      box.querySelector("#savePkg").onclick = async () => {
        try {
          await api(`/api/restaurants/${rid}/packages`, { method: "POST", body: { id: p?.id, name: $("#pName").value, pricePerHead: Number($("#pPrice").value), minHeadcount: Number($("#pMin").value), vegOnly: $("#pVeg").checked, slots: read() } });
          await render(); msg.innerHTML = `<div class="ok">Package saved. Committees near you can now pick it.</div>`;
        } catch (e) { $("#pkgErrors").innerHTML = `<div class="error">${(e.fields?.list || [e.message]).map(esc).join("<br>")}</div>`; }
      };
      box.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    draw();
  }
}

async function calendar() {
  const c = await api(`/api/restaurants/${rid}/calendar`);
  view.innerHTML = `<div class="card"><h2>Booked capacity</h2><p class="muted">Max ${c.maxPerDay} plates a day. Blocked dates: ${c.blockedDates.length ? c.blockedDates.join(", ") : "none"}.</p>
    ${c.days.length ? `<table><tr><th>Date</th><th>Events</th><th class="num">Booked</th><th class="num">Free</th><th>Use</th></tr>${c.days.map((d) => `<tr><td>${esc(d.date)}</td><td>${d.events.map((e) => `${esc(e.name)} (${e.heads})`).join(", ")}</td><td class="num">${d.booked}</td><td class="num">${Math.max(0, c.maxPerDay - d.booked)}</td><td style="width:30%"><div class="progress"><div style="width:${Math.min(100, d.booked / c.maxPerDay * 100)}%"></div></div></td></tr>`).join("")}</table>` : "<p>No bookings yet.</p>"}</div>`;
}

async function payments() {
  const p = await api(`/api/restaurants/${rid}/payments`);
  view.innerHTML = `<div class="card"><h2>Payments <span class="demo-tag">simulated</span></h2>
    <div class="grid g3"><div><div class="muted">Advances received</div><div class="price">${inr(p.totals.advance)}</div></div><div><div class="muted">Balances released</div><div class="price">${inr(p.totals.balance)}</div></div><div><div class="muted">Cancellation payouts (net)</div><div class="price">${inr(p.totals.cancellation)}</div></div></div>
    <table style="margin-top:12px"><tr><th>Event</th><th>Date</th><th class="num">Food</th><th class="num">Commission 10%</th><th class="num">Payout</th><th class="num">Advance</th><th class="num">Balance</th><th class="num">Cancellation</th><th>Status</th></tr>
    ${p.rows.map((r) => `<tr><td>${esc(r.name)}</td><td>${when(r.date)}</td><td class="num">${inr(r.food)}</td><td class="num">${inr(r.commission)}</td><td class="num">${inr(r.payout)}</td><td class="num">${inr(r.advance)}</td><td class="num">${inr(r.balance)}</td><td class="num">${inr(r.cancellation)}</td><td>${statusBadge(r.status)}</td></tr>`).join("")}</table>
    <p class="muted">Advance: 50% of your payout when you accept. Balance: the day after the event. No automatic discounts on event orders.</p></div>`;
}

async function feedback() {
  const f = await api(`/api/restaurants/${rid}/feedback`);
  view.innerHTML = `<div class="card"><h2>Private feedback</h2><p class="muted">Only you and Swiggy see this. No public star ratings for event orders.</p>
    ${f.length ? `<table><tr><th>Event</th><th class="num">Quantity</th><th class="num">Temperature</th><th class="num">Timing</th><th>Comment</th></tr>${f.map((x) => `<tr><td>${esc(x.name)}</td><td class="num">${x.quantity}/5</td><td class="num">${x.temperature}/5</td><td class="num">${x.timing}/5</td><td>${esc(x.comment)}</td></tr>`).join("")}</table>` : "<p>No feedback yet.</p>"}</div>`;
}

async function leads() {
  const l = await api(`/api/restaurants/${rid}/leads`);
  view.innerHTML = `<div class="card"><h2>Event demand near you</h2><p class="muted">Campus events by month. Open requests are events not yet booked. Use this to fill quiet months.</p>
    ${l.length ? `<table><tr><th>Month</th><th class="num">Events</th><th class="num">People</th><th class="num">Not yet booked</th></tr>${l.map((m) => `<tr><td>${esc(m.month)}</td><td class="num">${m.events}</td><td class="num">${m.heads}</td><td class="num">${m.unbooked}</td></tr>`).join("")}</table>` : "<p>No events yet.</p>"}</div>`;
}

async function settings() {
  const s = await api(`/api/restaurants/${rid}/settings`);
  const f = (id, label, val, type = "number", extra = "") => `<div class="field"><label for="${id}">${label}</label><input id="${id}" type="${type}" value="${esc(val ?? "")}" ${extra}></div>`;
  view.innerHTML = `<div class="card"><h2>Event order settings</h2><p class="muted">Set these once. Swiggy only sends requests that fit them.</p>
    <label style="color:var(--dark)"><input type="checkbox" id="eventOrders" ${s.eventOrders !== false ? "checked" : ""}> Take event orders</label>
    <div class="grid g3" style="margin-top:10px">
      ${f("maxPerDay", "Max plates a day", s.maxPerDay)}${f("maxPerSlot", "Max plates per time slot", s.maxPerSlot)}${f("minHeadcount", "Minimum headcount", s.minHeadcount)}
      ${f("noticeHours", "Notice needed (hours)", s.noticeHours)}${f("bigOrderThreshold", "A big order is more than (people)", s.bigOrderThreshold)}${f("bigOrderNoticeHours", "Notice for big orders (hours)", s.bigOrderNoticeHours)}
      ${f("eventDiscountPct", "Event discount off menu price (%)", Math.round((s.eventDiscount ?? 0.15) * 100))}
      ${f("priceClauseKg", "Price can change if chicken goes above (₹/kg, bookings over 14 days out)", s.priceClauseKg, "number", 'placeholder="optional"')}
      ${f("blockedDates", "Blocked dates (YYYY-MM-DD, comma separated)", (s.blockedDates || []).join(", "), "text")}
      <div class="field"><label for="deliveryMode">Delivery</label><select id="deliveryMode"><option value="swiggy" ${s.deliveryMode !== "own" ? "selected" : ""}>Swiggy riders in waves</option><option value="own" ${s.deliveryMode === "own" ? "selected" : ""}>Our own van</option></select></div>
      <div class="field"><label for="packing">Packing</label><select id="packing"><option value="boxed" ${s.packing !== "trays" ? "selected" : ""}>Boxed meals</option><option value="trays" ${s.packing === "trays" ? "selected" : ""}>Bulk trays</option></select></div>
    </div>
    <div class="notice"><b>Rules for event orders</b><ul><li>Valid FSSAI number and GST registration on your Swiggy profile.</li><li>Food ready no more than 60 minutes before serving; hot food kept above 60°C and eaten within about 4 hours; sealed, labelled boxes.</li><li>Diet labels must match the RSVP counts.</li><li>All-in price; nothing added after the committee pays.</li><li>Reply to requests within 4 hours.</li><li>If you cancel, you pay the same charge a committee would.</li></ul></div>
    <button id="save">Save settings</button></div>`;
  $("#save").onclick = () => act(async () => {
    const body = { eventOrders: $("#eventOrders").checked };
    ["maxPerDay", "maxPerSlot", "minHeadcount", "noticeHours", "bigOrderThreshold", "bigOrderNoticeHours", "eventDiscountPct", "priceClauseKg", "blockedDates", "deliveryMode", "packing"].forEach((k) => body[k] = $("#" + k).value);
    await api(`/api/restaurants/${rid}/settings`, { method: "PUT", body });
    msg.innerHTML = `<div class="ok">Settings saved.</div>`;
  });
}
