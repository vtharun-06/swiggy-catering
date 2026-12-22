// Contact checks for "Request a call" and saved restaurants.
// Indian mobile numbers: 10 digits starting 6-9, optionally written with +91, 91 or 0 in front.
export function normaliseIndianMobile(input) {
  const digits = String(input ?? "").replace(/[\s\-()]/g, "");
  const m = digits.match(/^(?:\+91|91|0)?([6-9]\d{9})$/);
  return m ? m[1] : null;
}
