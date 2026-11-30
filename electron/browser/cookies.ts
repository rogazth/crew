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
 * the list arrives from the renderer, so nothing in it is trusted.
 */
export function cookieDetails(value: unknown): CookiesSetDetails | null {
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
    url: `${c.secure ? "https" : "http"}://${c.host.replace(/^\./, "")}${path}`,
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
export async function importCookies(ses: Session, list: unknown): Promise<CookieImportResult> {
  if (!Array.isArray(list) || list.length > MAX_COOKIES) return { imported: 0, failed: 0 };
  let imported = 0;
  let failed = 0;
  await Promise.all(
    list.map(async (item: unknown) => {
      const details = cookieDetails(item);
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

/**
 * Whether a cookie for `host` (".example.com" or "app.example.com") belongs
 * to the site at `url`: the same host, a parent domain of it, or one under it.
 * A bare top-level name (".com") belongs to no site.
 */
export function cookieForSite(host: string, url: string): boolean {
  let page: string;
  try {
    page = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  const cookie = host.replace(/^\./, "").toLowerCase();
  if (!cookie.includes(".") && cookie !== "localhost") return false;
  return page === cookie || page.endsWith(`.${cookie}`) || cookie.endsWith(`.${page}`);
}

/**
 * How Chromium tells two cookies apart: a host-only cookie and a domain
 * cookie of the same name and path are two cookies, not one. A partition key
 * (CHIPS) would be part of it too; neither side carries one here, so every
 * cookie compared is unpartitioned.
 */
export function cookieKey(domain: string, hostOnly: boolean, name: string, path: string): string {
  return `${hostOnly ? "host" : "domain"}\n${domain.replace(/^\./, "").toLowerCase()}\n${name}\n${path || "/"}`;
}

/** The key an incoming cookie would take, as `cookieDetails` would set it. */
function incomingKey(cookie: ImportedCookie): string | null {
  const details = cookieDetails(cookie);
  if (!details) return null;
  const hostOnly = details.domain === undefined;
  return cookieKey(cookie.host, hostOnly, cookie.name, details.path ?? "/");
}

export type SiteImportResult = CookieImportResult & {
  /** Cookies the person already had: theirs stay, and the agent's are not applied. */
  skipped: number;
};

/**
 * The cookies a page handed over from an agent's browser brings, into the
 * session `sessionFor` gives for the pages' saved partition, never an
 * incognito one: only the site's own, validated one by one as any import,
 * and only those the person does not have already. A page could have signed
 * the agent in to someone else's account; the person's own sign-in to the
 * site must survive it, so a cookie they hold (same domain, name and path,
 * host-only or not) is never replaced.
 */
export async function importSiteCookies(
  sessionFor: (partition: string) => Session,
  partition: string,
  url: string,
  list: unknown,
): Promise<SiteImportResult> {
  if (!Array.isArray(list)) return { imported: 0, failed: 0, skipped: 0 };
  const own = list.filter((item: unknown): item is ImportedCookie => {
    const host = (item as Partial<ImportedCookie> | null)?.host;
    return typeof host === "string" && cookieForSite(host, url);
  });
  const ses = sessionFor(partition);
  // What the person holds for these domains, and those under them, read once per domain.
  const held = new Set<string>();
  const domains = new Set(own.map((cookie) => cookie.host.replace(/^\./, "").toLowerCase()));
  for (const domain of domains) {
    const theirs = await ses.cookies.get({ domain }).catch(() => []);
    for (const cookie of theirs) {
      held.add(cookieKey(cookie.domain ?? domain, cookie.hostOnly === true, cookie.name, cookie.path ?? "/"));
    }
  }
  const fresh = own.filter((cookie) => {
    const key = incomingKey(cookie);
    return key === null || !held.has(key);
  });
  const result = await importCookies(ses, fresh);
  return {
    imported: result.imported,
    failed: result.failed + (list.length - own.length),
    skipped: own.length - fresh.length,
  };
}
