// Shared helpers for all pages.
export async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { "content-type": "application/json" }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Request failed (${res.status})`); e.authUrl = data.authUrl; e.fields = data.fields; throw e; }
  return data;
}
export const inr = (n) => "₹" + Math.round(Number(n) || 0).toLocaleString("en-IN");
export const when = (iso) => iso ? new Date(iso).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "-";
export const time = (iso) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export function showError(el, e) { el.innerHTML = `<div class="error">${esc(e.message || e)}${e.authUrl ? ` <a href="${esc(e.authUrl)}">Sign in to Swiggy</a>` : ""}</div>`; }
export const STATUS = {
  draft: ["Draft", ""], quoted: ["Quotes ready", "orange"], no_quotes: ["No quotes", "red"], voting: ["Voting", "orange"], chosen: ["Option chosen", "orange"],
  locked: ["Waiting for restaurant", "purple"], confirmed: ["Confirmed", "green"], needs_rebook: ["Needs rebooking", "red"], cancelled: ["Cancelled", "red"], completed: ["Delivered", "green"],
};
export const statusBadge = (s) => { const [t, c] = STATUS[s] || [s, ""]; return `<span class="badge ${c}" data-status="${esc(s)}">${esc(t)}</span>`; };
// Veg / non-veg mark, rating chip, FSSAI badge
export const dot = (isVeg) => isVeg === true ? '<span class="vd" title="Veg"></span>' : isVeg === false ? '<span class="nvd" title="Non-veg"></span>' : "";
export const ratingChip = (r) => r ? `<span class="rating">★ ${esc(r)}</span>` : "";
export const fssaiBadge = (f) => f?.verified ? `<span class="fssai" data-fssai title="Licence ${esc(f.number)}">✓ FSSAI verified${f.demo ? " (demo licence)" : ""}</span>` : "";

export async function renderHeader(active, { audience } = {}) {
  const st = await api("/api/status").catch(() => ({ mode: "?" }));
  const h = document.createElement("header");
  h.innerHTML = `<a class="logo" href="/"><span class="mark">🍽</span>Event Orders <span class="proto">Prototype</span></a>
    <span class="badge ${st.mode === "live" ? "green" : "purple"}" id="mode-badge">${st.mode === "live" ? "Live Swiggy MCP" : "Demo mode (offline Swiggy stand-in)"}</span>
    ${st.mode === "live" && !st.connected && st.authUrl ? `<a class="btn" href="${esc(st.authUrl)}">Sign in to Swiggy</a>` : ""}
    <nav><a href="/" class="${active === "committee" ? "active" : ""}">Committee</a><a href="/restaurant.html" class="${active === "restaurant" ? "active" : ""}">Restaurant dashboard</a>
      ${audience ? `<button class="bell" id="bell" aria-label="Notifications">🔔<span class="count hidden" id="bellCount">0</span></button>` : ""}</nav>`;
  document.body.prepend(h);
  const f = document.createElement("footer");
  f.className = "disclaimer";
  f.textContent = "Student prototype for Swiggy Food for Thought 2.0 by a team from IIM Kozhikode. Not an official Swiggy product. Demo data only: restaurants marked (demo) are fictional and no real orders are placed.";
  document.body.append(f);
  if (audience) st.bell = startBell(audience);
  return st;
}

// Bell with unread count, a panel, and a toast for anything new. Polls every 10 seconds.
function startBell(audience) {
  const wrap = document.createElement("div"); wrap.className = "toast-wrap"; document.body.append(wrap);
  let seen = null, items = [], lastTo = null, panel = null;
  const toast = (n) => { const t = document.createElement("div"); t.className = `toast ${n.kind || ""}`; t.dataset.toast = n.id; t.textContent = n.text; wrap.append(t); setTimeout(() => t.remove(), 6000); };
  const go = (n) => { if (n.eventId && audience() === "committee") location.href = `/#/event/${n.eventId}`; };
  const draw = () => {
    if (!panel) return;
    panel.innerHTML = `<div class="head"><b>Notifications</b><button class="ghost small" id="readAll">Mark all read</button></div>
      ${items.length ? items.map((n) => `<a class="notif ${n.read ? "" : "unread"}" data-nid="${esc(n.id)}">${esc(n.text)}<span class="muted">${when(n.at)}</span></a>`).join("") : `<p class="muted" style="padding:10px 14px">Nothing yet.</p>`}`;
    panel.querySelector("#readAll").onclick = async (e) => { e.stopPropagation(); await api("/api/notifications/read-all", { method: "POST", body: { to: audience() } }); refresh(); };
    panel.querySelectorAll("[data-nid]").forEach((a) => a.onclick = async (e) => { e.stopPropagation(); const n = items.find((x) => x.id === a.dataset.nid); await api(`/api/notifications/${n.id}/read`, { method: "POST" }).catch(() => {}); panel.remove(); panel = null; refresh(); go(n); });
  };
  async function refresh() {
    const to = audience(); if (!to) return;
    if (to !== lastTo) { seen = null; lastTo = to; }
    const r = await api(`/api/notifications?to=${encodeURIComponent(to)}`).catch(() => null); if (!r) return;
    items = r.items;
    const c = document.getElementById("bellCount"); c.textContent = r.unread > 9 ? "9+" : r.unread; c.classList.toggle("hidden", !r.unread);
    if (seen) items.filter((n) => !n.read && !seen.has(n.id)).slice(0, 3).forEach(toast);
    seen = new Set(items.map((n) => n.id));
    draw();
  }
  document.getElementById("bell").onclick = (e) => {
    e.stopPropagation();
    if (panel) { panel.remove(); panel = null; return; }
    panel = document.createElement("div"); panel.className = "notif-panel"; panel.id = "notifPanel"; document.body.append(panel); draw();
  };
  document.addEventListener("click", (e) => { if (panel && !panel.contains(e.target)) { panel.remove(); panel = null; } });
  refresh(); setInterval(refresh, 10000);
  return { refresh };
}
