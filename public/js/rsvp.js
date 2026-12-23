import { api, when, esc, $, showError, renderHeader } from "/js/common.js";
await renderHeader("rsvp");
const id = decodeURIComponent(location.pathname.split("/")[2] || "");
const app = $("#app");
async function render(note) {
  let ev;
  try { ev = await api(`/api/events/${encodeURIComponent(id)}/public`); } catch (e) { return showError(app, e); }
  app.innerHTML = `<h1>RSVP: ${esc(ev.brief.name)}</h1><p class="muted">${when(ev.brief.eventTime)} · ${esc(ev.brief.venue || "")}</p>${note || ""}
    <div class="card"><p>Your box will be labelled with your name and diet.</p>
      <div class="field"><label for="name">Your name</label><input id="name" style="width:100%"></div>
      <div class="field"><label for="diet">Diet</label><select id="diet"><option value="">Pick one</option><option value="veg">Veg</option><option value="nonveg">Non-veg</option><option value="jain">Jain (no onion, no garlic)</option><option value="vegan">Vegan</option></select></div>
      <div class="field"><label for="allergy">Allergy (optional)</label><input id="allergy" placeholder="e.g. peanuts" style="width:100%"></div>
      <p class="muted">We store only your name, diet and allergy for the labels, and delete them after the event.</p>
      <button id="go">Send RSVP</button></div>`;
  $("#go").onclick = async () => {
    try { await api(`/api/events/${encodeURIComponent(id)}/rsvp`, { method: "POST", body: { name: $("#name").value, diet: $("#diet").value, allergy: $("#allergy").value } }); render(`<div class="ok">Done. Your box will be labelled.</div>`); }
    catch (e) { render(`<div class="error">${esc(e.message)}</div>`); }
  };
}
render();
