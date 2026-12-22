// Tiny JSON-file store. Fine for a single-campus prototype.
import fs from "node:fs";
import path from "node:path";

export function createDb(file, seed = {}) {
  let data;
  try { data = JSON.parse(fs.readFileSync(file, "utf8")); } catch { data = { events: {}, restaurants: {}, seq: 1, ...seed }; }
  const save = () => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + ".tmp", JSON.stringify(data, null, 2)); fs.renameSync(file + ".tmp", file); };
  save();
  return {
    get data() { return data; },
    nextId(prefix) { data.seq = (data.seq || 1) + 1; save(); return `${prefix}${data.seq}`; },
    save,
  };
}
