import type { LinksHost, PageSays } from "./linkHost";
import type { RemoteEnv } from "./protocol";
import type { ReleaseList } from "./update";

/** Which page this is of those scripts/phone-host.mjs serves over the tailnet, by the word it leaves in each (scripts/phone/dress.mjs). Null in any other window. */
export const PHONE_RELEASE: string | null = (globalThis.document?.querySelector?.('meta[name="crew-release"]') as HTMLMetaElement | null | undefined)?.content ?? null;
export const ON_PHONE = PHONE_RELEASE !== null;

/** Its host carries each socket to a crewd and says the token itself: the page never has one. */
const NO_TOKEN = "-";

function socketTo(id: string): string {
  const url = new URL(`/__crew/ws/${id}`, window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

/** The crewd of the Crew installed there. */
export const phoneDaemonInfo = async () => ({ url: socketTo("installed"), token: NO_TOKEN });

/** The other crewds its host reaches. All of them through it, as a page on HTTPS opens no plain socket. */
export const phoneMachines = {
  async list(): Promise<RemoteEnv[]> {
    const response = await fetch("/__crew/machines");
    if (!response.ok) throw new Error("The machines did not come");
    const list = (await response.json()) as { id: string; name: string }[];
    return list.map(({ id, name }) => ({ id, name, host: "localhost", port: 0, user: "", ssh: "" }));
  },
  token: async (): Promise<string> => NO_TOKEN,
  endpoint: async (id: string): Promise<string> => socketTo(id),
};

async function askLinks<T>(what: "icon" | "page", at: string): Promise<T | null | undefined> {
  const response = await fetch(`/__crew/links/${what}?at=${encodeURIComponent(at)}`);
  return response.ok ? ((await response.json()) as T | null) : undefined;
}

/** What a page of the web cannot ask others, its host does: the same reader as in the app (electron/links). */
export const phoneLinks: LinksHost = {
  icon: (origin) => askLinks<string>("icon", origin),
  page: (url) => askLinks<PageSays>("page", url),
};

/** The page asks no other site. A host from before it was asked this has none to give. */
export async function phoneReleases(): Promise<ReleaseList> {
  const response = await fetch("/__crew/releases");
  if (!response.ok) throw new Error("The versions did not come");
  return (await response.json()) as ReleaseList;
}
