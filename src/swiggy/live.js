// Real Swiggy MCP (Food server) over Streamable HTTP with OAuth 2.1 + PKCE.
// Sign-in is the user's own Swiggy phone number and OTP in their browser.
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";

const FOOD_URL = process.env.SWIGGY_FOOD_MCP_URL || "https://mcp.swiggy.com/food";

class FileOAuthProvider {
  constructor(file, redirectUrl) {
    this.file = file;
    this._redirectUrl = redirectUrl;
    this.pendingAuthUrl = null;
  }
  read() { try { return JSON.parse(fs.readFileSync(this.file, "utf8")); } catch { return {}; } }
  write(patch) { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify({ ...this.read(), ...patch }, null, 2), { mode: 0o600 }); }
  get redirectUrl() { return this._redirectUrl; }
  get clientMetadata() {
    return {
      client_name: "Swiggy Event Orders (student prototype)",
      redirect_uris: [this._redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: "mcp:tools mcp:resources mcp:prompts",
    };
  }
  clientInformation() { return this.read().client; }
  saveClientInformation(info) { this.write({ client: info }); }
  tokens() { return this.read().tokens; }
  saveTokens(tokens) { this.write({ tokens }); }
  redirectToAuthorization(url) { this.pendingAuthUrl = url.toString(); }
  saveCodeVerifier(v) { this.write({ verifier: v }); }
  codeVerifier() { const v = this.read().verifier; if (!v) throw new Error("No PKCE verifier saved"); return v; }
  clear() { this.write({ tokens: undefined, verifier: undefined }); }
}

export function createLiveSwiggy({ dataDir, redirectUrl }) {
  const provider = new FileOAuthProvider(path.join(dataDir, "swiggy-oauth.json"), redirectUrl);
  let client = null;
  let transport = null;

  async function connect() {
    if (client) return { connected: true };
    transport = new StreamableHTTPClientTransport(new URL(FOOD_URL), { authProvider: provider });
    const c = new Client({ name: "swiggy-event-orders", version: "0.1.0" });
    try {
      await c.connect(transport);
      client = c;
      return { connected: true };
    } catch (e) {
      if (e instanceof UnauthorizedError || provider.pendingAuthUrl) {
        return { connected: false, authUrl: provider.pendingAuthUrl };
      }
      throw e;
    }
  }

  return {
    mode: "live",
    async isConnected() { return (await connect()).connected; },
    async connect() { return connect(); },
    async finishAuth(code) {
      if (!transport) transport = new StreamableHTTPClientTransport(new URL(FOOD_URL), { authProvider: provider });
      await transport.finishAuth(code);
      provider.pendingAuthUrl = null;
      client = null;
      return connect();
    },
    async signOut() { provider.clear(); client = null; },
    async callTool(name, args = {}) {
      const st = await connect();
      if (!st.connected) return { success: false, error: { message: "Sign in to Swiggy first", authUrl: st.authUrl } };
      const res = await client.callTool({ name, arguments: args });
      if (res.structuredContent) return res.structuredContent;
      const text = (res.content || []).find((c) => c.type === "text")?.text;
      if (res.isError) return { success: false, error: { message: text || "Swiggy returned an error" } };
      try { return JSON.parse(text); } catch { return { success: true, data: { text } }; }
    },
  };
}
