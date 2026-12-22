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
export async function renderHeader(active) {
  const st = await api("/api/status").catch(() => ({ mode: "?" }));
  const h = document.createElement("header");
  h.innerHTML = `<a class="logo" href="/">Swiggy <span>Event Orders</span></a>
    <span class="badge ${st.mode === "live" ? "green" : "purple"}" id="mode-badge">${st.mode === "live" ? "Live Swiggy MCP" : "Demo mode (offline Swiggy stand-in)"}</span>
    ${st.mode === "live" && !st.connected && st.authUrl ? `<a class="btn" href="${esc(st.authUrl)}">Sign in to Swiggy</a>` : ""}
    <nav><a href="/" ${active === "committee" ? 'style="color:var(--orange)"' : ""}>Committee</a><a href="/restaurant.html" ${active === "restaurant" ? 'style="color:var(--orange)"' : ""}>Restaurant dashboard</a></nav>`;
  document.body.prepend(h);
  const f = document.createElement("footer");
  f.className = "disclaimer";
  f.textContent = "Student prototype for Swiggy Food for Thought 2.0 by a team from IIM Kozhikode. Not an official Swiggy product. Demo data only: restaurants marked (demo) are fictional and no real orders are placed.";
  document.body.append(f);
  return st;
}
