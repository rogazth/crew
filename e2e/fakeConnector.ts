// A connector's server, for specs: its MCP endpoint with a few tools, and a sign-in of its own (OAuth 2.1, as crates/crew-core/src/connectors/oauth.rs
// speaks it), a key instead, or nothing to ask. Also a page of logos. On 127.0.0.1, which crewd takes only with CREW_CONNECTORS_INSECURE=1.
import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export type FakeConnector = {
  origin: string;
  /** Its address, as a person would type it. */
  url: string;
  /** Who signs in on its page next. */
  who: string | null;
  /** It signs everyone out: nothing it gave out is taken any more. */
  signOut(): void;
  /** Whether it answers. */
  up: boolean;
  /** The keys it was given, in order. */
  keys: string[];
  close(): Promise<void>;
};

const TOOLS = [
  { name: "search_pages", description: "Finds pages by what they say. Answers up to 20.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  { name: "read_page", description: "Reads a page, whole.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  { name: "create_page", description: "Writes a new page.", inputSchema: { type: "object" }, annotations: { destructiveHint: false } },
];

const text = async (request: IncomingMessage) => {
  let body = "";
  for await (const piece of request) body += piece;
  return body;
};

/** `asks`: a sign-in, a key, a sign-in no app may register for, or nothing at all. */
export async function fakeConnector(asks: "sign-in" | "key" | "no-apps" | "nothing" = "sign-in", key = "sk-right"): Promise<FakeConnector> {
  const codes = new Map<string, { challenge: string; who: string | null }>();
  const tokens = new Map<string, string | null>();
  const oauth = asks === "sign-in" || asks === "no-apps";

  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const at = new URL(request.url ?? "/", fake.origin);
    const say = (status: number, body: unknown, headers: Record<string, string> = {}) => response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
    const bearer = request.headers.authorization?.replace(/^Bearer ?/, "") ?? "";
    if (at.pathname.startsWith("/logo/")) {
      const [, , colour = "888", letter = ""] = at.pathname.split("/");
      return void response.writeHead(200, { "content-type": "image/svg+xml" }).end(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="14" fill="#${colour}"/><text x="32" y="45" font-size="38" font-family="sans-serif" font-weight="700" fill="#fff" text-anchor="middle">${letter}</text></svg>`);
    }
    if (!fake.up) return say(503, { error: "down" });
    if (oauth && at.pathname === "/.well-known/oauth-protected-resource/mcp") return say(200, { resource: fake.url, authorization_servers: [fake.origin] });
    if (oauth && at.pathname === "/.well-known/oauth-authorization-server")
      return say(200, {
        issuer: fake.origin,
        authorization_endpoint: `${fake.origin}/authorize`,
        token_endpoint: `${fake.origin}/token`,
        ...(asks === "sign-in" && { registration_endpoint: `${fake.origin}/register` }),
        userinfo_endpoint: `${fake.origin}/userinfo`,
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
      });
    if (asks === "sign-in" && at.pathname === "/register") {
      const { redirect_uris } = JSON.parse(await text(request)) as { redirect_uris: string[] };
      return say(201, { client_id: randomUUID(), redirect_uris, token_endpoint_auth_method: "none" });
    }
    if (oauth && at.pathname === "/authorize") {
      const code = randomUUID();
      codes.set(code, { challenge: at.searchParams.get("code_challenge") ?? "", who: fake.who });
      const back = new URL(at.searchParams.get("redirect_uri")!);
      back.searchParams.set("code", code);
      back.searchParams.set("state", at.searchParams.get("state")!);
      return void response.writeHead(302, { location: back.href }).end();
    }
    if (oauth && at.pathname === "/token") {
      const form = new URLSearchParams(await text(request));
      const code = codes.get(form.get("code") ?? "");
      codes.delete(form.get("code") ?? "");
      if (!code || createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url") !== code.challenge) return say(400, { error: "invalid_grant" });
      const token = `at-${randomUUID()}`;
      tokens.set(token, code.who);
      return say(200, { access_token: token, token_type: "Bearer", expires_in: 3600 });
    }
    if (oauth && at.pathname === "/userinfo") return tokens.has(bearer) ? say(200, { sub: tokens.get(bearer) ?? "1", ...(tokens.get(bearer) && { email: tokens.get(bearer) }) }) : say(401, {});
    if (at.pathname !== "/mcp") return say(404, {});
    if (asks !== "sign-in" && bearer) fake.keys.push(bearer);
    if (asks !== "nothing" && !tokens.has(bearer) && !(asks !== "sign-in" && bearer === key)) {
      return say(401, {}, oauth ? { "www-authenticate": `Bearer resource_metadata="${fake.origin}/.well-known/oauth-protected-resource/mcp"` } : {});
    }
    if (request.method !== "POST") return say(405, {});
    const { id, method, params } = JSON.parse(await text(request)) as { id?: number; method: string; params?: { protocolVersion?: string } };
    if (id === undefined) return void response.writeHead(202).end();
    const result = method === "initialize" ? { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } } : method === "tools/list" ? { tools: TOOLS } : {};
    return say(200, { jsonrpc: "2.0", id, result });
  };

  const server = createServer((request, response) => void answer(request, response).catch(() => response.destroy()));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const fake: FakeConnector = {
    origin,
    url: `${origin}/mcp`,
    who: "ana@fieldnotes.example",
    signOut: () => tokens.clear(),
    up: true,
    keys: [],
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  return fake;
}
