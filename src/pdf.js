// Approval pack PDF for the faculty adviser, sponsors and committee records.
import PDFDocument from "pdfkit";

const rs = (n) => "Rs " + Math.round(n).toLocaleString("en-IN");

export function approvalPackPdf(ev, res) {
  const doc = new PDFDocument({ size: "A4", margin: 48 });
  doc.pipe(res);
  const chosen = ev.quotes.find((q) => q.id === ev.chosenQuoteId);
  doc.fontSize(18).text("Event catering approval pack", { continued: false });
  doc.moveDown(0.3).fontSize(10).fillColor("#666").text(`Swiggy Event Orders (prototype) · Event ${ev.id} · generated ${new Date().toLocaleString("en-IN")}`);
  doc.fillColor("#000").moveDown();

  doc.fontSize(12).text("1. Event");
  doc.fontSize(10).text(`${ev.brief.name}, ${new Date(ev.brief.eventTime).toLocaleString("en-IN")}`);
  doc.text(`Venue: ${ev.brief.venue || "-"}  |  Final headcount: ${ev.headcount} (veg ${ev.brief.vegCount}, Jain ${ev.brief.jainCount}, vegan ${ev.brief.veganCount})`);
  doc.text(`Budget per head: ${ev.brief.budgetPerHead ? rs(ev.brief.budgetPerHead) : "-"}`);
  // The built-in PDF font covers Latin-1 only, so other characters are replaced.
  const latin = (t) => String(t).replace(/₹/g, "Rs ").replace(/[^\x20-\xFF\n]/g, "?");
  if (ev.brief.specialRequests) doc.text(`Special requests: ${latin(ev.brief.specialRequests)}`);
  if (ev.brief.campusRules) doc.text(`Campus rules for vendors: ${latin(ev.brief.campusRules)}`);
  doc.moveDown();

  doc.fontSize(12).text("2. Quotes compared (all-in price per head)");
  ev.quotes.forEach((q) => {
    doc.fontSize(10).text(`${q.label}${q.id === ev.chosenQuoteId ? "  (CHOSEN)" : ""}: ${rs(q.allInPerHead)} per head, total ${rs(q.total)}`);
    q.parts.forEach((p) => {
      let line;
      if (p.package) line = `${p.restaurantName}: package "${p.package.name}" at ${rs(p.vegPlate.eventPrice)} per head. ${p.package.slots.map((s) => `${s.slot}: ${s.dishes.map((d) => d.name).join(", ")}`).join("; ")}`;
      else if (p.custom) line = `${p.restaurantName}: custom menu at ${rs(p.vegPlate.eventPrice)} per head. ${p.custom.menu.join(", ")}`;
      else line = `${p.restaurantName}: ${p.heads} people. Veg: ${p.vegPlate.items.map((i) => i.name).join(" + ")} at ${rs(p.vegPlate.eventPrice)}${p.nonVegPlate ? `. Non-veg: ${p.nonVegPlate.items.map((i) => i.name).join(" + ")} at ${rs(p.nonVegPlate.eventPrice)}` : ""}`;
      doc.fontSize(9).fillColor("#444").text(`   ${latin(line)}`);
    });
    doc.fillColor("#000");
  });
  doc.moveDown();

  if (chosen) {
    doc.fontSize(12).text("3. Invoice summary (chosen option)");
    const lines = [["Food (event price)", chosen.foodTotal], ["GST on food, 5% (collected by Swiggy, s.9(5))", chosen.gst], ["Packaging", chosen.packaging], ["Delivery in waves", chosen.delivery], ["Event fee (waived for student committees)", chosen.fee], ["Total", chosen.total]];
    lines.forEach(([k, v]) => doc.fontSize(10).text(`${k}: ${rs(v)}`));
    doc.moveDown(0.5);
    doc.fontSize(12).text("4. Restaurant details");
    chosen.parts.forEach((p) => doc.fontSize(10).text(`${p.restaurantName}, ${p.area || ""}. FSSAI no.: ${p.fssai?.number ? `${p.fssai.number}${p.fssai.demo ? " (demo number, not a real licence)" : ""}` : "____________"}  GSTIN: ____________ (from the restaurant's Swiggy profile in production)`));
    doc.moveDown();
  }

  doc.fontSize(12).text("5. Terms agreed at lock");
  doc.fontSize(9).text("Headcount can change by up to 10% until 48 hours before the event. Cancellation: free more than 7 days before; 25% at 2-7 days; 50% at 24-48 hours; 100% under 24 hours. The same charges apply if the restaurant cancels, and Swiggy rebooks. Food is ready no more than 60 minutes before serving and should be eaten within 4 hours.");
  doc.moveDown();
  doc.fontSize(12).text("6. Sign-off");
  doc.fontSize(10).text("Committee head: ____________________     Treasurer: ____________________     Faculty adviser / sponsor: ____________________");
  doc.moveDown().fontSize(8).fillColor("#888").text("Prototype document. Restaurant event prices, advance and invoice are simulated; licence numbers are placeholders.");
  doc.end();
}
