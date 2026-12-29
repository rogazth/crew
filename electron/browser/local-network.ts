import { originOf, type SitePermission } from "../../src/lib/browser/permissions";
import { isNearer, spaceOfAddress, spaceOfHost, type Space } from "../../src/lib/browser/space";

/**
 * A page from the web does not reach what runs on this computer, on the person's other machines or on their network, unless they let it.
 * Chromium's own rule for it is not in Electron, and that a page can't read an answer does not keep it from asking: so every request is
 * looked at before it goes. Going to an address is not reaching it from a page: it shows, and sign-ins come back that way.
 * A page of another machine is the person's own to that machine alone: to this computer and to the network it is one from the web.
 */

/** How long a name is taken to be where it was found. Chromium holds its addresses for longer, so this rarely asks a server. */
const FOUND_MS = 5000;
const HELD = 500;
/** Of a service worker, which asks for no page. */
const NO_PAGE = -1;

/** The part of Electron's request that is read here. */
export type Going = {
  id: number;
  url: string;
  resourceType: string;
  webContentsId?: number | undefined;
  initiatorOrigin?: string | undefined;
  frame?: Frame | null | undefined;
};
type Frame = { url: string; parent: Frame | null };

/** What is asked for: `machine` is the one of the person's others that it would reach. */
export type Reach = { origin: string; kind: SitePermission; machine: string | null };

function keep<K, V>(map: Map<K, V>, key: K, value: V) {
  map.delete(key);
  map.set(key, value);
  if (map.size > HELD) map.delete(map.keys().next().value as K);
}

/** Where hosts are. A name says nothing of it: `127.0.0.1.nip.io` is this computer. */
export class Places {
  private readonly found = new Map<string, { at: number; space: Space | Promise<Space> }>();
  /** The farthest each name has been: a page whose name moves to this computer under it is still from the web. */
  private readonly farthest = new Map<string, Space>();

  private readonly addressesOf: (host: string) => Promise<readonly string[]>;
  private readonly isOwn: (host: string) => boolean;
  private readonly now: () => number;

  /** `isOwn`: a machine of the person's, by its address: what it serves is their own. */
  constructor(addressesOf: (host: string) => Promise<readonly string[]>, isOwn: (host: string) => boolean = () => false, now: () => number = Date.now) {
    this.addressesOf = addressesOf;
    this.isOwn = isOwn;
    this.now = now;
  }

  of(host: string): Space | Promise<Space> {
    const said = this.isOwn(host) ? "own" : spaceOfHost(host);
    if (said) return said;
    const held = this.found.get(host);
    if (held && this.now() - held.at < FOUND_MS) return held.space;
    const space = this.look(host);
    keep(this.found, host, { at: this.now(), space });
    void space.then((is) => this.found.get(host)?.space === space && keep(this.found, host, { at: this.now(), space: is }));
    return space;
  }

  async ofPage(host: string): Promise<Space> {
    const now = await this.of(host);
    return this.farthest.get(host) ?? now;
  }

  private async look(host: string): Promise<Space> {
    // One that has none is nowhere, and what is asked of it fails by itself.
    const spaces = (await this.addressesOf(host).catch(() => [])).map(spaceOfAddress);
    if (spaces.length === 0) return "web";
    const far = spaces.reduce((one, other) => (isNearer(one, other) ? other : one), this.farthest.get(host) ?? "own");
    keep(this.farthest, host, far);
    return spaces.reduce((one, other) => (isNearer(other, one) ? other : one));
  }
}

const hostOf = (url: string): string | null => (URL.canParse(url) && /^(?:https?|wss?):/i.test(url) ? new URL(url).hostname : null);

/** Whose request it is. A frame with no origin of its own, as a sandboxed one, is its page's. */
function askerOf({ initiatorOrigin, frame }: Going, page: string | null): string | null {
  const said = originOf(initiatorOrigin);
  if (said) return said;
  try {
    for (let at = frame; at; at = at.parent) {
      const origin = originOf(at.url);
      if (origin) return origin;
    }
  } catch {
    // The frame is gone.
  }
  return originOf(page);
}

type Rules = {
  places: Places;
  /** The address of the page a request comes from. */
  pageUrl: (request: Going) => string | null;
  /** The machine whose `localhost` it means, if not this computer's. */
  machineOf: (request: Going) => string | null;
  /** The other machine of the person's that a host is, also once it is no longer theirs. */
  machineAt: (host: string) => string | null;
  /** What the person said, or says now. Null: nobody answered. */
  allows: (request: Going, reach: Reach) => Promise<{ allow: boolean; kept: boolean } | null>;
};

export class LocalNetwork {
  /** Questions that are open: a page asks for many things at once, and the person is asked once. */
  private readonly asked = new Map<string, Promise<boolean>>();
  /** Refused, this once, until the page goes: some ask again each second. */
  private readonly refused = new Map<number, Set<string>>();
  /** What main is about to ask for itself. */
  private readonly expected: string[] = [];
  /** Where main's own requests set out to, as a site's icon, by their id: one that is sent on to somewhere nearer is stopped. */
  private readonly ours = new Map<number, { space: Promise<Space>; machine: string | null }>();

  private readonly rules: Rules;

  constructor(rules: Rules) {
    this.rules = rules;
  }

  /** Whether a request may go. At once for most. */
  may(request: Going): true | Promise<boolean> {
    const { places } = this.rules;
    const host = hostOf(request.url);
    if (!host) return true;
    if (request.resourceType === "mainFrame") {
      // Where a page comes from is noted as it loads, before its name can be another place.
      void places.of(host);
      return true;
    }
    const asker = askerOf(request, this.rules.pageUrl(request));
    if (!asker) return this.mayNobodys(request, host);
    const from = hostOf(asker)!;
    const theirs = this.rules.machineAt(from);
    if (!theirs && ((from === host && spaceOfHost(host)) || spaceOfHost(from) === "own")) return true;
    const to = places.of(host);
    return to === "web" || (theirs && theirs === this.rules.machineOf(request)) ? true : this.weigh(request, asker, theirs ? null : from, to);
  }

  /** Whether what a page names, as its icon, is no nearer than the page. */
  async isWithin(url: string, page: string): Promise<boolean> {
    const [host, from] = [hostOf(url), hostOf(page)];
    if (!host || !from) return !host;
    const theirs = this.rules.machineAt(from);
    if (theirs) return this.rules.machineAt(host) === theirs || (await this.rules.places.of(host)) === "web";
    return !isNearer(await this.rules.places.of(host), await this.rules.places.ofPage(from));
  }

  /** Main asks for this itself, for as long as it takes. Nothing else tells its requests from those of a worker that says nobody's name. */
  expect(url: string): () => void {
    const { href } = new URL(url);
    this.expected.push(href);
    return () => void this.taken(href);
  }

  /** The page went, and what it was refused with it. */
  forget(pageId: number) {
    this.refused.delete(pageId);
    this.refused.delete(NO_PAGE);
  }

  /** `from` is null for a page that is as far as one can be. */
  private async weigh(request: Going, origin: string, from: string | null, to: Space | Promise<Space>): Promise<boolean> {
    const space = await to;
    if (!isNearer(space, from === null ? "web" : await this.rules.places.ofPage(from))) return true;
    const machine = space === "own" ? this.rules.machineOf(request) : null;
    const kind: SitePermission = space === "home" ? "local-network" : machine ? "machine-apps" : "local-apps";
    const page = request.webContentsId ?? NO_PAGE;
    const key = `${origin} ${kind} ${machine ?? ""}`;
    if (this.refused.get(page)?.has(key)) return false;
    const open = this.asked.get(key);
    if (open) return open;
    const answer = this.rules.allows(request, { origin, kind, machine }).then((said) => {
      if (said && !said.allow && !said.kept) this.refused.set(page, (this.refused.get(page) ?? new Set()).add(key));
      return said?.allow === true;
    });
    this.asked.set(key, answer);
    void answer.finally(() => this.asked.delete(key)).catch(() => {});
    return answer;
  }

  private taken(href: string): boolean {
    const at = this.expected.indexOf(href);
    if (at >= 0) this.expected.splice(at, 1);
    return at >= 0;
  }

  /** One that says nobody's name. Main's own goes where it set out to; any other to the web, and no nearer. */
  private async mayNobodys({ id, url, webContentsId, initiatorOrigin }: Going, host: string): Promise<boolean> {
    if (webContentsId !== undefined) return false;
    const to = { space: Promise.resolve(this.rules.places.of(host)), machine: this.rules.machineAt(host) };
    const first = this.ours.get(id);
    if (!first) {
      if (initiatorOrigin !== undefined || !this.taken(new URL(url).href)) return (await to.space) === "web";
      keep(this.ours, id, to);
      return true;
    }
    if (first.machine && first.machine === to.machine) return true;
    return !isNearer(await to.space, first.machine ? "web" : await first.space);
  }
}
