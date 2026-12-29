import { create } from "zustand";
import { certificateExceptionsSetting, withHost, withoutHost } from "../lib/browser/certificates";
import { decide, forget, sitePermissionsSetting, type SiteDecision, type SitePermission } from "../lib/browser/permissions";
import { browserHost } from "../lib/host";
import { keptSetting } from "./keptSetting";

/** What the person decided about each site: what it may use, and whether its bad certificate is let by. Main asks nobody for what is here. */
const permissions = keptSetting(sitePermissionsSetting);
const certificates = keptSetting(certificateExceptionsSetting);
/** Hosts let by from a private page: until the window closes, and never written down. */
const usePassing = create<{ hosts: string[] }>()(() => ({ hosts: [] }));

/** Main has what it was told before this window opened, until all of it is read. */
const sayPermissions = () => void (permissions.isRead() && browserHost()?.setSitePermissions(permissions.now()));
const sayCertificates = () => browserHost()?.setCertificateExceptions?.([...new Set([...certificates.now(), ...usePassing.getState().hosts])]);

let started = false;
/** Reads them and keeps main told. */
export function startSites() {
  if (started) return;
  started = true;
  permissions.watch(sayPermissions);
  certificates.watch(sayCertificates);
  void permissions.ready().then(sayPermissions);
  void certificates.ready().then(sayCertificates);
}

export const useSitePermissions = permissions.useValue;

/** `ask` forgets what was decided. */
export const decideSite = (origin: string, kinds: readonly SitePermission[], decision: SiteDecision | "ask") =>
  permissions.change((held) => (decision === "ask" ? kinds.reduce((left, kind) => forget(left, origin, kind), held) : decide(held, origin, kinds, decision)));

/** Nothing that was decided of a site is left: it asks for each again. */
export const forgetSite = (origin: string) => permissions.change((held) => forget(held, origin));

export const useTrusted = (host: string | null): boolean => {
  const kept = certificates.useValue();
  const passing = usePassing((state) => state.hosts);
  return host !== null && (kept.includes(host) || passing.includes(host));
};

/** Lets a host by in spite of its certificate. Main knows at once, so the page can be loaded again, however long it takes to be kept. */
export function trustHost(host: string, isPrivate: boolean) {
  startSites();
  if (isPrivate) usePassing.setState(({ hosts }) => ({ hosts: withHost(hosts, host) }));
  else void certificates.change((hosts) => withHost(hosts, host));
  sayCertificates();
}

export function distrustHost(host: string) {
  startSites();
  usePassing.setState(({ hosts }) => ({ hosts: withoutHost(hosts, host) }));
  void certificates.change((hosts) => withoutHost(hosts, host));
  sayCertificates();
}
