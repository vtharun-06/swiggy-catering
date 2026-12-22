import { createDemoSwiggy } from "./demo.js";
import { createLiveSwiggy } from "./live.js";

export class SwiggyError extends Error {
  constructor(message, extra = {}) { super(message); Object.assign(this, extra); }
}

export function createSwiggy({ mode, dataDir, redirectUrl }) {
  const impl = mode === "live" ? createLiveSwiggy({ dataDir, redirectUrl }) : createDemoSwiggy();
  // Unwraps { success, data } and throws on failure.
  impl.call = async (name, args) => {
    const r = await impl.callTool(name, args);
    if (!r || r.success === false || r.isError) throw new SwiggyError(r?.error?.message || `Swiggy tool ${name} failed`, { tool: name, authUrl: r?.error?.authUrl });
    return r.data ?? r;
  };
  return impl;
}
