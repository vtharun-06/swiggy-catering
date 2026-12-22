// Tiny JSON-file store. Fine for a single-campus prototype.
// On a hosted demo (serverless), each browser gets its own copy of the data, keyed by a session id that the
// browser sends. Servers there are short-lived, so the browser keeps a snapshot and restores it when a server
// has lost it (see /api/_snapshot and /api/_restore in server.js).
import fs from "node:fs";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";

export const sessionStore = new AsyncLocalStorage();
const MAX_SESSIONS = 300;

export function createDb(file, { multi = false, init = () => {} } = {}) {
  const fresh = () => ({ events: {}, restaurants: {}, seq: 1, rev: 0 });
  let data;
  if (!multi) {
    try { data = JSON.parse(fs.readFileSync(file, "utf8")); } catch { data = fresh(); }
    init(data);
  }
  const spaces = new Map();
  const current = () => {
    if (!multi) return data;
    const id = sessionStore.getStore() || "anon";
    let d = spaces.get(id);
    if (!d) {
      d = fresh(); init(d); spaces.set(id, d);
      if (spaces.size > MAX_SESSIONS) spaces.delete(spaces.keys().next().value);
    }
    return d;
  };
  const save = () => {
    const d = current();
    d.rev = (d.rev || 0) + 1;
    if (multi) return;
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + ".tmp", JSON.stringify(d, null, 2)); fs.renameSync(file + ".tmp", file);
  };
  if (!multi) save();
  return {
    get data() { return current(); },
    nextId(prefix) { const d = current(); d.seq = (d.seq || 1) + 1; save(); return `${prefix}${d.seq}`; },
    save,
    // Hosted demo only: put back a browser's snapshot when this server has an older copy.
    restore(snapshot) {
      if (!multi) return false;
      const d = current();
      if (!snapshot || typeof snapshot !== "object" || !snapshot.events || !snapshot.restaurants || (snapshot.rev || 0) <= (d.rev || 0)) return false;
      spaces.set(sessionStore.getStore() || "anon", snapshot);
      return true;
    },
  };
}
