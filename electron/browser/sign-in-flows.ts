/**
 * The sign-ins the window started, as pure decisions: what it may ask to have
 * opened, and which request to Crew's listener is a flow's redirect
 * (sign-in-loopback.ts).
 */

import type { SignInRequest } from "../../src/lib/browser/bridge";

export type PendingFlow = { state: string; redirectUri: string };

/**
 * An OAuth state, long enough to be unguessable: unreserved URL characters,
 * and base64's `+/=`, since a CLI's own flow mints its state its own way.
 */
const STATE = /^[A-Za-z0-9._~+/=-]{8,256}$/;
const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"]);

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function isLoopback(url: URL): boolean {
  return LOOPBACK.has(url.hostname);
}

/** A redirect URI to listen on: plain http on loopback, with a port (Crew's own or a CLI's), and nothing after the path. */
function redirectUriOk(value: string): boolean {
  const url = parse(value);
  return !!url && url.protocol === "http:" && isLoopback(url) && url.port !== "" && url.search === "" && url.hash === "" && !url.username && !url.password;
}

/** Where a sign-in may start: the service's page over https; plain http only on loopback (a fake server in tests). */
function authUrlOk(value: string): boolean {
  const url = parse(value);
  if (!url || url.username || url.password) return false;
  return url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url));
}

/** Keeps only a well-formed request: this arrives from the renderer. */
export function signInRequest(value: unknown): SignInRequest | null {
  if (typeof value !== "object" || value === null) return null;
  const { state, authUrl, redirectUri } = value as Partial<Record<keyof SignInRequest, unknown>>;
  if (typeof state !== "string" || !STATE.test(state)) return null;
  if (typeof authUrl !== "string" || authUrl.length > 8192 || !authUrlOk(authUrl)) return null;
  if (typeof redirectUri !== "string" || redirectUri.length > 2048 || !redirectUriOk(redirectUri)) return null;
  return { state, authUrl, redirectUri };
}

/** Whether `url` goes to the flow's redirect URI: the same origin and path, whatever its query. */
export function landsOn(url: string, redirectUri: string): boolean {
  const target = parse(url);
  const redirect = parse(redirectUri);
  if (!target || !redirect) return false;
  return target.protocol === redirect.protocol && target.host === redirect.host && target.pathname === redirect.pathname;
}

/**
 * The pending flow `url` is the redirect of, or null. Anyone on this Mac can
 * reach the port, so a wrong state fails nothing: only a pending flow's own
 * redirect is caught.
 */
export function caughtState(url: string, flows: ReadonlyMap<string, PendingFlow>): string | null {
  const state = parse(url)?.searchParams.get("state");
  const flow = state ? flows.get(state) : undefined;
  return flow && landsOn(url, flow.redirectUri) ? flow.state : null;
}
