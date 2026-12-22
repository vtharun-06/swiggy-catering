// Shared helpers for all pages.
// On the hosted demo, servers are short-lived: each browser has its own demo data (a session id), keeps a copy of
// it in localStorage, and puts it back whenever a server answers with an older copy. Locally this is harmless:
// the local server never sends the x-db-rev header, so none of it runs.
const SID_KEY = "eo-demo-session", SNAP_KEY = "eo-demo-snapshot";
const urlSid = new URLSearchParams(location.search).get("s");
export const demoSession = (urlSid && /^[\w-]{6,40}$/.test(urlSid)) ? urlSid : (localStorage.getItem(SID_KEY) || (() => {
  const id = "d" + (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "") : String(Math.random()).slice(2)).slice(0, 20);
  localStorage.setItem(SID_KEY, id); return id;
})());
const ownSession = demoSession === localStorage.getItem(SID_KEY);
const readSnap = () => { try { return JSON.parse(localStorage.getItem(SNAP_KEY) || "null"); } catch { return null; } };
let restoring = null, hosted = false;
export const isHostedDemo = () => hosted;
async function rawFetch(path, opts) {
  const headers = { "content-type": "application/json", "x-demo-session": demoSession, ...(opts.headers || {}) };
  if (ownSession) headers["x-demo-rev"] = String(readSnap()?.rev || 0);
  return fetch(path, { ...opts, headers });
}
// If this server holds an older copy than this browser, put the browser's copy back. Returns true if it did.
async function restoreIfBehind(serverRev) {
  if (!ownSession || Number.isNaN(serverRev)) return false;
  const snap = readSnap();
  if (!snap || serverRev >= (snap.rev || 0)) return false;
  const r = await rawFetch("/api/_restore", { method: "POST", body: JSON.stringify({ data: snap }) });
  return !!(await r.json().catch(() => ({}))).restored;
}
// Unwraps a response that carries a newer copy of this browser's data, and keeps that copy.
function unwrap(data) {
  if (!data || data.__demoWrapped !== true) return data;
  const cur = readSnap();
  if (ownSession && (data.snapshot?.rev || 0) > (cur?.rev || 0)) { try { localStorage.setItem(SNAP_KEY, JSON.stringify(data.snapshot)); } catch {} }
  return data.body;
}
export async function api(path, opts = {}, attempt = 0) {
  if (restoring) await restoring.catch(() => {});
  const res = await rawFetch(path, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const rev = res.headers.get("x-db-rev");
  if (rev !== null) {
    hosted = true;
    if (attempt < 6) {
      const p = restoreIfBehind(Number(rev)); restoring = p;
      const restored = await p.catch(() => false).finally(() => { if (restoring === p) restoring = null; });
      // Retry when this server was behind (the copy may have gone to a different server, so try again).
      if (restored || res.status === 409) return api(path, opts, attempt + 1);
    }
  }
  const data = unwrap(await res.json().catch(() => ({})));
  if (!res.ok) { const e = new Error(data?.error || `Request failed (${res.status})`); e.authUrl = data?.authUrl; e.fields = data?.fields; throw e; }
  return data;
}
// Opens a file (the approval pack PDF) after making sure the server has this browser's data.
export async function openFile(url) {
  const win = window.open("", "_blank");
  try {
    let res = await rawFetch(url, {});
    for (let i = 0; i < 6 && res.status === 409; i++) { await restoreIfBehind(Number(res.headers.get("x-db-rev"))); res = await rawFetch(url, {}); }
    if (!res.ok) throw new Error(unwrap(await res.json().catch(() => ({})))?.error || `Request failed (${res.status})`);
    const href = URL.createObjectURL(await res.blob());
    if (win) win.location.href = href; else location.href = href;
  } catch (e) { if (win) win.close(); alertBox(e.message); }
}
function alertBox(msg) {
  const t = document.createElement("div"); t.className = "toast"; t.textContent = msg; t.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:50";
  document.body.appendChild(t); setTimeout(() => t.remove(), 5000);
}
// For plain links (PDF, shared vote and RSVP pages): carries the demo session so the right data is found.
export const withSession = (url) => url + (url.includes("?") ? "&" : "?") + "s=" + encodeURIComponent(demoSession);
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
