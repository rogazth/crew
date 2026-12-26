import { client } from "../lib/client";
import { LOCAL } from "../lib/client/registry";
import { browserHost } from "../lib/host";
import type { CookieRead, CookieSource } from "../lib/protocol";
import { isHere } from "./machines";

/** The browsers of this computer that sign-ins can be copied from: their names and their profiles', and nothing in them. The window's own crewd is the one that looks, so when it is on another computer there are none. */
export async function sourcesHere(): Promise<CookieSource[]> {
  if (!browserHost() || !(await isHere(LOCAL))) return [];
  return client.request<CookieSource[]>("browser_cookie_sources", {}, LOCAL).catch(() => []);
}

/** Reads one of them, once the person chose it. macOS asks them too. */
export const readSource = (sourceId: string) => client.request<CookieRead>("browser_cookies_read", { sourceId }, LOCAL);
