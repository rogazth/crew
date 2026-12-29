import { hostLabel } from "./url";

/**
 * The site an address is of, as it is named wherever the person is asked about it: what they read is what they let an agent use. Null for what is no
 * site, as a page that went nowhere yet.
 */
export function siteOf(url: string): string | null {
  const inner = url.startsWith("blob:") ? url.slice("blob:".length) : url;
  if (!URL.canParse(inner)) return null;
  const parsed = new URL(inner);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  // `mail.example.` is `mail.example`, and not another site to be asked about.
  parsed.hostname = parsed.hostname.replace(/\.$/, "");
  return hostLabel(parsed);
}

/** Where a document is, and the origin its scripts have: `about:blank` has that of whoever opened it, and one its server shut in a box has none. */
export type Place = { url: string; origin: string };

/** Whose site a document is, by what its scripts can reach and not by its address alone. Null when nobody can say. */
export const siteOfPage = ({ url, origin }: Place): string | null => siteOf(origin) ?? siteOf(url);

/** An address that says it, for a document whose own does not. */
export const addressOfPage = ({ url, origin }: Place): string => (siteOf(url) ? url : origin);
