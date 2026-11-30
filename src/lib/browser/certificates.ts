import { defineSetting } from "../settingsEngine/define";

/**
 * Sites whose invalid certificate the person chose to get past, from Crew's
 * error page over the page and nowhere else: an agent driving a page never
 * reaches it. Main lets these hosts through for every request; the daemon
 * reads the same key for the agents' own browser, so the format is fixed: a
 * JSON array of lowercase host names, no scheme, no port. Free of DOM and
 * Electron, since both sides import it.
 */

/** window → main: the whole list, each time it changes. */
export const CERT_EXCEPTIONS_CHANNEL = "browser:cert-exceptions";

const MAX_HOSTS = 500;
/** A DNS name or an IP literal, as `URL.hostname` spells it. */
const HOST = /^(?:[a-z0-9-]{1,63}\.)*[a-z0-9-]{1,63}$|^\[[0-9a-f:.]+\]$/;

/** Anything malformed is dropped entry by entry: the list arrives from storage, or from the renderer. */
export function parseCertificateExceptions(value: unknown): string[] {
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];
  const hosts = new Set<string>();
  for (const entry of raw.slice(0, MAX_HOSTS)) {
    if (typeof entry !== "string") continue;
    const host = entry.trim().toLowerCase().replace(/\.$/, "");
    if (HOST.test(host)) hosts.add(host);
  }
  return [...hosts];
}

export const certificateExceptionsSetting = defineSetting<string[]>({
  key: "browser.cert_exceptions",
  scope: "global",
  fallback: [],
  parse: parseCertificateExceptions,
  format: (hosts) => JSON.stringify(hosts),
});

/** The host an exception is kept under: `api.example.com` for `https://API.example.com:8443/x`. */
export function certificateHost(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "wss:") return null;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    return HOST.test(host) ? host : null;
  } catch {
    return null;
  }
}

export function withHost(hosts: readonly string[], host: string): string[] {
  return hosts.includes(host) ? [...hosts] : [...hosts, host];
}

export function withoutHost(hosts: readonly string[], host: string): string[] {
  return hosts.filter((entry) => entry !== host);
}

/** Chromium's net error range for certificates: -200 to -299. */
export function isCertificateError(code: number): boolean {
  return code <= -200 && code >= -299;
}

/**
 * The code as Chrome prints it under its error pages: `NET::ERR_CERT_DATE_INVALID`
 * for a certificate, `ERR_NAME_NOT_RESOLVED` for the rest. Chromium hands over
 * the name (`ERR_...`); a code it didn't name reads as its number.
 */
export function errorCodeLabel(code: number, description: string): string {
  const name = /^(?:net::)?(ERR_[A-Z0-9_]+)$/i.exec(description.trim())?.[1]?.toUpperCase() ?? NAMES[code] ?? `ERROR ${code}`;
  return isCertificateError(code) ? `NET::${name}` : name;
}

/** The ones Crew words on its error page, for when Chromium's description isn't the name. */
const NAMES: Record<number, string> = {
  [-100]: "ERR_CONNECTION_CLOSED",
  [-101]: "ERR_CONNECTION_RESET",
  [-102]: "ERR_CONNECTION_REFUSED",
  [-105]: "ERR_NAME_NOT_RESOLVED",
  [-106]: "ERR_INTERNET_DISCONNECTED",
  [-109]: "ERR_ADDRESS_UNREACHABLE",
  [-118]: "ERR_CONNECTION_TIMED_OUT",
  [-200]: "ERR_CERT_COMMON_NAME_INVALID",
  [-201]: "ERR_CERT_DATE_INVALID",
  [-202]: "ERR_CERT_AUTHORITY_INVALID",
  [-310]: "ERR_TOO_MANY_REDIRECTS",
  [-324]: "ERR_EMPTY_RESPONSE",
};
