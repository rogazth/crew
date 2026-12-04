/** A web address's host, as its favicon is asked for: no `www.`, lower case; empty when it has none. */
export function siteHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

/** The host's favicon through Google's resolver, which the CSP's img-src allows. */
export const siteIconUrl = (host: string) => `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`;

/**
 * What each host's favicon turned out to be, for the run, so a link drawn again shows it at once.
 * When there is none the resolver answers with its own 16px globe rather than a 404: the size is
 * what tells a hit (wider than 16) from a miss.
 */
export const siteIconFound = new Map<string, boolean>();

export const isSiteIconHit = (image: HTMLImageElement) => image.naturalWidth > 16;
