import type { CookieSource, ImportedCookie } from "../protocol";

/** "Chrome (Work)": the browser, and the name its owner gave the profile. */
export const sourceName = ({ browser, profile }: CookieSource): string => (profile ? `${browser} (${profile})` : browser);

export type CookieSite = { site: string; cookies: ImportedCookie[] };

/**
 * What was read, by site. A cookie's host is the site's or a part of it, `gist.github.com`: the shortest one that holds it says whose it is. No browser
 * keeps a cookie for all of `co.uk`, so two sites under it never become one.
 */
export function sitesOf(cookies: readonly ImportedCookie[]): CookieSite[] {
  const bare = (host: string) => host.replace(/^\./, "").toLowerCase();
  const hosts = [...new Set(cookies.map(({ host }) => bare(host)))].sort((a, b) => a.length - b.length);
  const siteOf = new Map(hosts.map((host) => [host, hosts.find((whole) => host === whole || (host.endsWith(`.${whole}`) && whole.includes(".")))!]));
  const sites = new Map<string, ImportedCookie[]>();
  for (const cookie of cookies) {
    const site = siteOf.get(bare(cookie.host))!.replace(/^www\.(?=.+\.)/, "");
    sites.set(site, [...(sites.get(site) ?? []), cookie]);
  }
  return [...sites].map(([site, own]) => ({ site, cookies: own })).sort((a, b) => a.site.localeCompare(b.site));
}

/** What an import did, in words. */
export function importSaid(sites: number, failed: number): string {
  const done = `Copied the sign-ins of ${sites === 1 ? "1 site" : `${sites.toLocaleString("en-US")} sites`}`;
  return failed > 0 ? `${done}, but for ${failed.toLocaleString("en-US")} of their cookies` : done;
}
