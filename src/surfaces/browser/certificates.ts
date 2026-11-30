import { useEffect, useSyncExternalStore } from "react";
import {
  certificateExceptionsSetting,
  withHost,
  withoutHost,
} from "../../lib/browser/certificates";
import { defineSetting } from "../../lib/settingsEngine/define";
import { browserHost, type BrowserHost } from "../../lib/host";
import { peekSetting, readSetting, setSetting, useSetting, watchSetting } from "../../lib/settingsEngine/store";

/**
 * The window's half of getting past an invalid certificate: the list the
 * person kept, sent whole to main each time it changes. Only Crew's error page
 * adds to it, and only from a person's click.
 */

/** Main's side of the list. Optional until the preload offers it; until then main lets no one through. */
type CertificateHost = BrowserHost & { setCertificateExceptions?: (hosts: string[]) => void };

/**
 * What each kept host's certificate was refused for, to say so in the site's
 * card. This computer's alone: the daemon's list keeps host names and nothing else.
 */
const certificateCodesSetting = defineSetting<Record<string, string>>({
  key: "browser:certificate-codes",
  scope: "device",
  fallback: {},
  parse: (raw) => {
    try {
      const value: unknown = raw ? JSON.parse(raw) : {};
      if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
      return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    } catch {
      return {};
    }
  },
  format: (codes) => (Object.keys(codes).length > 0 ? JSON.stringify(codes) : null),
});

/**
 * Hosts let through from an incognito page: for this run only, and never
 * written down, as nothing of an incognito page outlives the app.
 */
let passing: string[] = [];
const passingListeners = new Set<() => void>();

function publish(): void {
  const kept = peekSetting(certificateExceptionsSetting);
  (browserHost() as CertificateHost | null)?.setCertificateExceptions?.([...new Set([...kept, ...passing])]);
}

let loaded: Promise<void> | null = null;

/** Read once per window; later calls share the first read. */
export function loadCertificateExceptions(): Promise<void> {
  if (!loaded) {
    watchSetting(certificateExceptionsSetting, publish);
    loaded = readSetting(certificateExceptionsSetting).then(publish, publish);
  }
  return loaded;
}

export type TrustedCertificate = { host: string; code: string | null };

/** Every host the person let past its certificate, kept or for this run. */
export function useTrustedCertificates(): (host: string | null) => TrustedCertificate | null {
  useEffect(() => {
    void loadCertificateExceptions();
  }, []);
  const kept = useSetting(certificateExceptionsSetting);
  const codes = useSetting(certificateCodesSetting);
  const run = useSyncExternalStore(
    (cb) => {
      passingListeners.add(cb);
      return () => passingListeners.delete(cb);
    },
    () => passing,
  );
  return (host) => (host && (kept.includes(host) || run.includes(host)) ? { host, code: codes[host] ?? null } : null);
}

/** The person chose to continue to `host` despite `code`; resolves once main lets it through. */
export async function trustCertificate(host: string, code: string, incognito: boolean): Promise<void> {
  await loadCertificateExceptions();
  if (incognito) {
    passing = withHost(passing, host);
    for (const cb of passingListeners) cb();
    publish();
    return;
  }
  const saving = setSetting(certificateExceptionsSetting, withHost(peekSetting(certificateExceptionsSetting), host));
  void setSetting(certificateCodesSetting, { ...peekSetting(certificateCodesSetting), [host]: code }).catch(() => {});
  // Held as soon as it is set, so main hears now, before the page loads again.
  publish();
  await saving.catch(() => {});
}

export async function distrustCertificate(host: string): Promise<void> {
  await loadCertificateExceptions();
  passing = withoutHost(passing, host);
  for (const cb of passingListeners) cb();
  const codes = { ...peekSetting(certificateCodesSetting) };
  delete codes[host];
  const saving = setSetting(certificateExceptionsSetting, withoutHost(peekSetting(certificateExceptionsSetting), host));
  void setSetting(certificateCodesSetting, codes).catch(() => {});
  publish();
  await saving.catch(() => {});
}
