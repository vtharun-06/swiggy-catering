import { api, inr, when, esc, $, showError, renderHeader } from "/js/common.js";
await renderHeader("vote");
const id = decodeURIComponent(location.pathname.split("/")[2] || "");
const app = $("#app");
async function render(note) {
  let ev;
  try { ev = await api(`/api/events/${encodeURIComponent(id)}/public`); } catch (e) { return showError(app, e); }
  const open = ["quoted", "voting"].includes(ev.status);
  app.innerHTML = `<h1>Vote: ${esc(ev.brief.name)}</h1>
    <p class="muted">${when(ev.brief.eventTime)} · ${ev.brief.headcount} people · ${esc(ev.brief.venue || "")}</p>
    ${note || ""}
    ${open ? `<div class="card"><div class="field"><label for="name">Your name</label><input id="name" placeholder="Name"></div>
    ${ev.quotes.map((q) => `<label class="quote" style="margin-bottom:10px;cursor:pointer;color:var(--dark)"><div class="row"><input type="radio" name="q" value="${q.id}"><b>${esc(q.label)}</b> · <span class="price" style="font-size:20px">${inr(q.allInPerHead)}</span> <span class="muted">per head</span> <span class="muted">(${ev.tally[q.id]} votes)</span></div>
      ${q.parts.map((p) => `<div class="muted">${esc(p.restaurantName)}: ${p.package ? `package "${esc(p.package.name)}": ${esc(p.package.slots.map((s) => s.dishes.map((d) => d.name).join(", ")).join(" + "))}` : p.custom ? `custom menu: ${esc(p.custom.menu.join(", "))}` : `${esc(p.vegPlate.items.map((i) => i.name).join(" + "))}${p.nonVegPlate && p.nonVegHeads ? ` / ${esc(p.nonVegPlate.items.map((i) => i.name).join(" + "))}` : ""}`}</div>`).join("")}</label>`).join("")}
    <button id="vote">Submit vote</button></div>` : `<div class="notice">Voting is closed. The committee head has chosen ${esc(ev.quotes.find((q) => q.id === ev.chosenQuoteId)?.label || "an option")}.</div>`}`;
  $("#vote")?.addEventListener("click", async () => {
    try {
      const pick = document.querySelector("input[name=q]:checked");
      await api(`/api/events/${encodeURIComponent(id)}/vote`, { method: "POST", body: { name: $("#name").value, quoteId: pick?.value } });
      render(`<div class="ok">Thanks, your vote is in. You can change it by voting again.</div>`);
    } catch (e) { render(`<div class="error">${esc(e.message)}</div>`); }
  });
}
render();
