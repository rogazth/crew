import type { CookiesSetDetails, Session } from "electron";
import type { CookieSameSite, ImportedCookie } from "../../src/lib/protocol";

/** Far past what one profile holds; a longer list is not from the daemon. */
const MAX_COOKIES = 50_000;
const MAX_FIELD = 8192;
const SAME_SITE: readonly CookieSameSite[] = ["unspecified", "no_restriction", "lax", "strict"];
const HOST = /^\.?[a-z0-9.-]+$/i;

export type CookieImportResult = { imported: number; failed: number };

function text(value: unknown, max = MAX_FIELD): value is string {
  return typeof value === "string" && value.length <= max;
}

/**
 * What `cookies.set` needs for one imported cookie, or null for a malformed one:
 * the list arrives from the renderer, so nothing in it is trusted. `from`: the host it is taken from, when that is known.
 */
export function cookieDetails(value: unknown, from?: string): CookiesSetDetails | null {
  if (typeof value !== "object" || value === null) return null;
  const c = value as Partial<ImportedCookie>;
  if (!text(c.host, 253) || !HOST.test(c.host) || !text(c.name) || !text(c.value) || !text(c.path)) return null;
  if (typeof c.secure !== "boolean" || typeof c.httpOnly !== "boolean") return null;
  if (!c.sameSite || !SAME_SITE.includes(c.sameSite)) return null;
  // The daemon writes a session cookie's missing end as null: it ends with the browser session, as one left out does.
  if (c.expires != null && (typeof c.expires !== "number" || !Number.isFinite(c.expires))) return null;

  const hostOnly = !c.host.startsWith(".");
  // A __Host- cookie must have no Domain and path /, or Chromium refuses it.
  const hostPrefixed = c.name.startsWith("__Host-");
  const path = hostPrefixed || !c.path.startsWith("/") ? "/" : c.path;
  return {
    url: `${c.secure ? "https" : "http"}://${from ?? c.host.replace(/^\./, "")}${path}`,
    name: c.name,
    value: c.value,
    ...(hostOnly || hostPrefixed ? {} : { domain: c.host }),
    path,
    secure: c.secure,
    httpOnly: c.httpOnly,
    sameSite: c.sameSite,
    ...(c.expires == null ? {} : { expirationDate: c.expires }),
  };
}

/** Adds to what the session already has; a cookie with the same name, domain and path is replaced. */
export async function importCookies(ses: Session, list: unknown, from?: string): Promise<CookieImportResult> {
  if (!Array.isArray(list) || list.length > MAX_COOKIES) return { imported: 0, failed: 0 };
  let imported = 0;
  let failed = 0;
  await Promise.all(
    list.map(async (item: unknown) => {
      const details = cookieDetails(item, from);
      if (!details) {
        failed++;
        return;
      }
      try {
        await ses.cookies.set(details);
        imported++;
      } catch {
        failed++;
      }
    }),
  );
  await ses.cookies.flushStore();
  return { imported, failed };
}

/** Hosts with no dots are nobody's site but this computer's. An address is only itself. */
const isAddress = (host: string) => host.startsWith("[") || /^[\d.]+$/.test(host);

/** The page's host and the domains above it that could be its site's, down to two names: which of those are a registry's (co.uk) the cookie store knows, and refuses. */
function domainsOf(host: string): string[] {
  if (isAddress(host) || !host.includes(".")) return [host];
  const names = host.split(".");
  return names.slice(0, -1).map((_, at) => names.slice(at).join("."));
}

/** The host of a page that may bring cookies: null for `http://com/`, whose cookies would be every .com's. */
function siteHost(url: string): string | null {
  if (!URL.canParse(url)) return null;
  const { hostname, protocol } = new URL(url);
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (protocol !== "https:" && protocol !== "http:") return null;
  return host.includes(".") || host.startsWith("[") || host === "localhost" ? host : null;
}

/**
 * Whether a cookie for `host` (".example.com" or "app.example.com") is one the page at `url` would be sent: of its very host, or of a
 * domain it is under. Not one of a host under it, which is another's.
 */
export function cookieForSite(host: string, url: string): boolean {
  const page = siteHost(url);
  if (!page) return false;
  const cookie = host.toLowerCase();
  if (!cookie.startsWith(".")) return cookie === page;
  const domain = cookie.slice(1);
  return domain === page || (!isAddress(page) && domain.includes(".") && page.endsWith(`.${domain}`));
}

export type SiteImportResult = CookieImportResult & {
  /** The person has something of that site here already: nothing was brought. */
  kept: boolean;
};

/**
 * The cookies a page handed over from an agent's browser brings, into the
 * session `sessionFor` gives for the pages' saved partition, never an
 * incognito one: only the site's own, validated one by one as any import, and
 * only where the person has none of that site. A page could have signed the
 * agent in to someone else's account. Beside theirs, one of its cookies with a
 * narrower path or another name is enough to put the person in it.
 */
export async function importSiteCookies(
  sessionFor: (partition: string) => Session,
  partition: string,
  url: string,
  list: unknown,
): Promise<SiteImportResult> {
  const none = { imported: 0, failed: 0, kept: false };
  const page = siteHost(url);
  if (!Array.isArray(list) || !page) return none;
  const own = list.filter((item: unknown): item is ImportedCookie => {
    const host = (item as Partial<ImportedCookie> | null)?.host;
    return typeof host === "string" && cookieForSite(host, url);
  });
  if (own.length === 0) return none;
  const ses = sessionFor(partition);
  // Each domain with those under it. One that cannot be read may have some.
  const theirs = await Promise.all(domainsOf(page).map((domain) => ses.cookies.get({ domain }).then((held) => held.length > 0, () => true)));
  if (theirs.includes(true)) return { ...none, kept: true };
  // As the page would set them itself: one for a registry's ending is refused, and not kept for the host of that name.
  const { imported, failed } = await importCookies(ses, own, page);
  return { imported, failed: failed + (list.length - own.length), kept: false };
}
