/**
 * What stands between any crewd and the person's browser. This window holds their sign-ins, so what they allowed is kept here and every
 * call is held to it, whichever machine it comes from and whoever it says it is for. A crewd's own gate (browser_access.rs) asks first and
 * in good manners; nothing it says or leaves out opens anything here.
 *
 * It outlives a window that loads again: what the person stopped or took back is so until they say otherwise.
 */

import type { AgentsSay, BrowserHold, GivenLeave, HoldAct, LeaveAnswer, RefusedLeave } from "../../src/lib/browser/bridge";
import { aliasOfHost, isPlainLoopback, onMachine } from "../../src/lib/browser/machines";
import { addressOfPage, siteOf, siteOfPage, type Place } from "../../src/lib/browser/site";
import { spaceOfHost } from "../../src/lib/browser/space";
import { LOCAL } from "../../src/lib/client/route";
import { STOPPED, type BrowserCall } from "./agent-tools";
import { createHolds, acts, type Lease } from "./holds";
import { createAsks } from "./leave-asks";
import { createLeaves, kinOf, type Who } from "./leaves";
import type { Scripts } from "./scripts";

/** A session that was stopped may ask again in a turn that began after. One that says nothing of its turns, after this long. */
export const STOP_MS = 10 * 60_000;
/** An older crewd gives up on a call at its budget: it is answered this much before. */
const ANSWER_MS = 3000;
/** The longest a call waits on the person, where its crewd takes the wait out of its time. */
const WAIT_MS = 65 * 60_000;
/** How long a page the person asked for has to come. */
const COMING_MS = 60_000;

export const NOBODY =
  "This window lets in only sessions the user said yes to, and this call names none. If you are an agent, call the tool as yourself and not as the user. Your own browser needs no leave: open_tab without browser \"user\".";
export const UNKNOWN = "Crew's window does not know the session this call is for, so the user cannot be asked about it.";
export const DECLINED = "Declined by the user. Don't ask again unless they ask you to. Your own browser still works: open_tab without browser \"user\".";
export const NO_ANSWER =
  "The user has not answered yet: your request to use their browser is on their screen, in Crew. Call this tool again, the same way, to keep waiting for their answer; do nothing else until then.";
export const BARRED = "The user took this tab back and stopped you. Do not use their browser again unless they ask.";
const NOT_A_SITE = (url: string) => `Only http(s) pages open in Crew's browser, not ${url}`;
/** A document whose origin nobody can say is nobody's to give leave for. */
export const NO_SITE = "The page in this tab is blank, or did not load, and is of no site the user could let you use. Go somewhere with browser_navigate.";
const NOT_YOURS = (tab: string) => `${tab} is the user's tab, so it stays open; release_tab lets go of it.`;
const AWAY = "Crew does not know yet how to reach that machine's localhost from here. Try again in a moment.";

/** What a crewd says of who calls, and since when its turn uses the browser. */
type Caller = Who & { began: number | null };

type Options = {
  now?: () => number;
  /** Where a tab's page is now, by main's own sight; null for one that is not loaded. */
  whereIs: (tab: string) => (Place & { title: string }) | null;
  usedAt: (tab: string) => number;
  /** What a machine's `localhost` is called here; null for this computer's, undefined while nobody knows. */
  aliasOf: (machine: string) => string | null | undefined;
  /** Whether a host is on this computer or its network. */
  isNear: (host: string) => Promise<boolean>;
  end: (tab: string, why: string) => void;
  tell: (machine: string, method: string, params: object) => Promise<unknown>;
  scripts: (changed: () => void) => Scripts;
  /** Closes every window that opened while an agent had the page it came of. */
  closePopups: () => void;
  onHolds: (holds: BrowserHold[]) => void;
  /** Something the window draws changed, or what a machine may be told of. */
  changed: () => void;
};

const text = (value: unknown, max = 200): value is string => typeof value === "string" && value !== "" && value.length <= max;

function callerOf({ caller }: BrowserCall, now: number): Caller | null {
  const { sessionId, name, parents, turnMs } = (caller ?? {}) as Partial<NonNullable<BrowserCall["caller"]>>;
  if (!text(sessionId)) return null;
  return {
    sessionId,
    name: typeof name === "string" ? name.slice(0, 200) : "",
    parents: Array.isArray(parents) ? parents.filter((id) => text(id)).slice(0, 16) : [],
    began: typeof turnMs === "number" && turnMs >= 0 ? now - turnMs : null,
  };
}

export function createGuard({ now = Date.now, whereIs, usedAt, aliasOf, isNear, end, tell, scripts: makeScripts, closePopups, onHolds, changed }: Options) {
  const leaves = createLeaves(now);
  const asks = createAsks(changed, now);
  const scripts = makeScripts(changed);
  /** The sessions the person stopped, and when. */
  const stops = new Map<string, number>();
  /** The last yes each had: it is over a stop from before. */
  const yeses = new Map<string, number>();
  /** Leave to bring a sign-in along, once: by session and site. */
  const brings = new Set<string>();
  /** The pages the person asked for themself, from an agent's own browser, by machine and site. */
  const coming = new Map<string, number>();
  /** The names that lead to this computer or its network, which they do not say themselves. */
  const foundNear = new Set<string>();
  let last: BrowserHold[] = [];
  /** The workspace each tab in use is in. */
  const workspaces = new Map<string, string>();
  /** The pages that wait to go on, by tab: who takes the tab from its agent ends that too. */
  const going = new Map<string, Set<AbortController>>();
  let ends: ReturnType<typeof setTimeout> | undefined;
  const holds = createHolds({
    now,
    usedAt,
    end,
    onChange: (list) => {
      const gone = last.filter(({ tab }) => !list.some((hold) => hold.tab === tab));
      last = list;
      for (const [tab, waits] of going) if (!isLocked(tab)) for (const wait of waits) wait.abort();
      onHolds(list);
      // Whoever let go of a page leaves nothing running in it. What the person said of one stands.
      for (const [tab] of scripts.running()) if (gone.some((hold) => hold.tab === tab)) scripts.clean(tab);
      changed();
    },
  });

  /** An agent has it to itself. */
  const isLocked = (tab: string) => last.some((hold) => hold.tab === tab && hold.acting && !hold.control);

  /** Leave that ended takes along the scripts that ran by it. Its end is looked for as it comes, and pushed on by each use. */
  const look = () => {
    for (const [tab, { machine, sessions, workspaceId, site }] of scripts.running()) {
      const [sessionId = "", ...parents] = sessions;
      if (!site || !leaves.has(machine, { sessionId, parents }, { workspaceId, site, near: false })) scripts.clean(tab);
    }
    clearTimeout(ends);
    const at = leaves.nextEnd();
    if (at !== Infinity) ends = setTimeout(look, Math.max(0, at - now()) + 1);
    changed();
  };

  const placeOf = (machine: string, url: string) => onMachine(url, aliasOf(machine) ?? null);

  const isStopped = (machine: string, caller: Caller): boolean => {
    const yes = yeses.get(`${machine}\n${caller.sessionId}`) ?? -Infinity;
    return kinOf(caller).some((id) => {
      const at = stops.get(`${machine}\n${id}`);
      return at !== undefined && at >= yes && (caller.began === null ? now() - at < STOP_MS : caller.began <= at);
    });
  };

  /** Ends all a session does here, and what those with it do: what the person's Stop is. */
  const stop = (machine: string, kin: ReadonlySet<string>) => {
    for (const id of kin) stops.set(`${machine}\n${id}`, now());
    leaves.drop(machine, kin);
    asks.drop((ask) => ask.machine === machine && kin.has(ask.sessionId));
    const tabs = new Set([...scripts.tabsOf(machine, kin), ...holds.stop(machine, kin)]);
    for (const tab of tabs) scripts.clean(tab);
    changed();
    return tabs;
  };

  const hostOf = (url: string) => new URL(url.replace(/^blob:/, "")).hostname;

  type Wish = { site: string; url: string; title: string; tab: string | null; signsIn: boolean };
  /** The sites a call needs leave for, in the order it touches them. */
  const wishesOf = (machine: string, call: BrowserCall, isOwn: boolean): Wish[] | string => {
    const wishes: Wish[] = [];
    // One that is not loaded is where the window says, and is looked at again as it comes up.
    const page = call.tool === "open_tab" ? null : (whereIs(call.tab) ?? (call.page ? { ...call.page, origin: "null" } : null));
    const site = page && siteOfPage(page);
    const to = typeof call.args.url === "string" && call.args.url !== "" ? call.args.url : null;
    if (page && !site && !to) return NO_SITE;
    // From a page of its own it may go on, wherever that led it.
    if (site && !(isOwn && call.tool === "browser_navigate" && to)) wishes.push({ site, url: addressOfPage(page), title: page.title, tab: call.tab, signsIn: false });
    if (call.tool === "open_tab" || (call.tool === "browser_navigate" && to)) {
      if (aliasOf(machine) === undefined && URL.canParse(to ?? "") && isPlainLoopback(hostOf(to!))) return AWAY;
      const url = placeOf(machine, to ?? "");
      const target = siteOf(url);
      if (!target || !/^https?:/i.test(url)) return NOT_A_SITE(to ?? "");
      wishes.push({ site: target, url, title: "", tab: null, signsIn: call.tool === "open_tab" && Array.isArray(call.args.cookies) && call.args.cookies.length > 0 });
    }
    return wishes;
  };

  /** A session of another machine has its own `localhost`, which is none of this computer. */
  const isItsOwn = (machine: string, url: string) => machine === LOCAL || (aliasOf(machine) ?? null) === (aliasOfHost(hostOf(url)) ?? undefined);
  /** Whether a page is on this computer or its network, for one that is not. */
  const nearOf = async (machine: string, url: string) => {
    if (isItsOwn(machine, url)) return false;
    const near = await isNear(hostOf(url));
    if (near) foundNear.add(hostOf(url));
    else foundNear.delete(hostOf(url));
    return near;
  };
  /** The same as far as the address itself says, or was found of its name when the call, or the page, asked to go there. */
  const isNearByName = (machine: string, url: string) => !isItsOwn(machine, url) && (foundNear.has(hostOf(url)) || !["web", null].includes(spaceOfHost(hostOf(url))));

  /**
   * The call, if it may run: with what it may read, and asked for if need be. Else why not, in words for the agent. `asking` says that the
   * wait is the person's; `isOwn` whether the session opened the tab.
   */
  const check = async (machine: string, call: BrowserCall, workspaceId: string, isOwn: (who: Who) => boolean, asking: (on: boolean) => void, signal: AbortSignal): Promise<BrowserCall | string> => {
    const said = callerOf(call, now());
    // One that is older does not say who calls. Its leases do.
    const lease: Lease | undefined = said ? undefined : holds.leaseOf(machine, call.tab);
    const who: Caller | null = said ?? (lease?.sessionId ? { sessionId: lease.sessionId, name: lease.holder, parents: [], began: null } : null);
    if (!who) return expected(machine, call) ? asPlaced(machine, call) : NOBODY;
    const acting = acts(call.tool);
    /** What the person, or another agent, has to say against it now. */
    const against = () => (isStopped(machine, who) ? BARRED : holds.refuses(machine, who, call.tab));
    if (call.tool === "close_tab") {
      const stands = () => (!isStopped(machine, who) && (!isOwn(who) || holds.needsYes(machine, who, call.tab, true)) ? NOT_YOURS(call.tab) : against());
      return stands() ?? { ...call, stands };
    }
    if (isStopped(machine, who)) return BARRED;
    const own = isOwn(who);
    const until = said ? WAIT_MS : Math.max(1000, (call.timeoutMs ?? 20_000) - ANSWER_MS);
    const started = now();
    // Each yes is for one thing. What else it needs is looked at again, as it is by then.
    for (;;) {
      const wishes = wishesOf(machine, call, own);
      if (typeof wishes === "string") return wishes;
      const missing = await firstMissing(machine, who, workspaceId, call.tab, wishes, acting);
      // The person may have said something meanwhile. From here on nothing is waited for.
      if (signal.aborted) return NO_ANSWER;
      const held = against();
      if (held) return held;
      if (!missing) {
        for (const { site } of wishes) leaves.use(machine, who, { workspaceId, site, near: false });
        break;
      }
      asking(true);
      const answer = await asks.ask({ machine, sessionId: who.sessionId, sessionName: who.name, workspaceId, ...missing }, kinOf(who), until - (now() - started), signal);
      asking(false);
      if (answer === "deny") return DECLINED;
      if (answer === "unknown") return UNKNOWN;
      if (answer === "later") return isStopped(machine, who) ? BARRED : NO_ANSWER;
    }
    if (call.args.cookies !== undefined) brings.delete(`${machine}\n${who.sessionId}\n${siteOf(placeOf(machine, String(call.args.url)))}`);
    workspaces.set(call.tab, workspaceId);
    holds.begin(machine, who, call.tab, acting);
    if (call.tool === "browser_evaluate") noteScript(call.tab, machine, who);
    const kin = { sessionId: who.sessionId, parents: who.parents };
    return {
      ...asPlaced(machine, call),
      caller: { sessionId: who.sessionId, parents: [...who.parents], name: who.name, turnMs: who.began === null ? 0 : now() - who.began },
      // Where the page is as each step runs, and not where it was when the call came.
      may: (place) => mayBe(machine, kin, workspaceId, place),
      // It may wait before it runs, and the tab be let go of or taken meanwhile.
      stands: () => against() ?? (holds.driveOf(call.tab) ? null : STOPPED),
    };
  };

  /** Leave for a document as it is: whose it is not known is nobody's. */
  const mayBe = (machine: string, who: Pick<Who, "sessionId" | "parents">, workspaceId: string, place: Place): boolean => {
    const site = siteOfPage(place);
    return site !== null && leaves.has(machine, who, { workspaceId, site, near: isNearByName(machine, addressOfPage(place)) });
  };

  const noteScript = (tab: string, machine: string, who: Pick<Who, "sessionId" | "name" | "parents">) => {
    const page = whereIs(tab);
    scripts.note(tab, { machine, name: who.name, sessions: new Set(kinOf(who)), workspaceId: workspaces.get(tab) ?? "", site: page && siteOfPage(page) });
  };

  /** Whoever has a tab to itself, and its leave for an address there. Null for a tab that is the person's. */
  const driverOf = (tab: string) => {
    const drive = isLocked(tab) ? holds.driveOf(tab) : null;
    const workspaceId = workspaces.get(tab);
    return drive && workspaceId !== undefined ? { ...drive, workspaceId } : null;
  };

  /** A page an agent has goes somewhere: by its press, its script or by itself, which nobody can tell apart. To a site it has no leave for it waits for the same yes as `browser_navigate`, and `onAsk` hears that it does. */
  const goes = (tab: string, url: string, onAsk: () => void = () => {}): true | Promise<boolean> => {
    const drive = driverOf(tab);
    const site = siteOf(url);
    if (!drive || !site) return true;
    const { machine, who, workspaceId } = drive;
    if (machine === LOCAL && leaves.has(machine, who, { workspaceId, site, near: false })) return true;
    return (async () => {
      const near = await nearOf(machine, url);
      if (leaves.has(machine, who, { workspaceId, site, near })) return true;
      const wait = new AbortController();
      const waits = going.get(tab) ?? new Set();
      going.set(tab, waits.add(wait));
      if (!isLocked(tab)) wait.abort();
      onAsk();
      const answer = await asks.ask({ machine, sessionId: who.sessionId, sessionName: who.name, workspaceId, site, url, title: "", tab: null, why: "site", near, signsIn: false }, kinOf(who), WAIT_MS, wait.signal, false);
      waits.delete(wait);
      if (waits.size === 0) going.delete(tab);
      return !wait.signal.aborted && (answer === "allow" || answer === "any");
    })();
  };

  const firstMissing = async (machine: string, who: Who, workspaceId: string, tab: string, wishes: Wish[], acting: boolean) => {
    for (const wish of wishes) {
      const near = await nearOf(machine, wish.url);
      const may = leaves.has(machine, who, { workspaceId, site: wish.site, near });
      if (!may || (wish.signsIn && !brings.has(`${machine}\n${who.sessionId}\n${wish.site}`))) return { ...wish, near, why: "site" as const };
    }
    const page = wishes.find((wish) => wish.tab !== null);
    if (page && holds.needsYes(machine, who, tab, acting)) return { ...page, near: false, why: "used" as const };
    return null;
  };

  /** The call as it was looked at: it goes where that said, and nowhere else it names, and what it brings is for there too. */
  const asPlaced = (machine: string, call: BrowserCall): BrowserCall => {
    const { url, cookies } = call.args;
    if (typeof url !== "string" || (call.tool !== "open_tab" && call.tool !== "browser_navigate")) return call;
    const to = placeOf(machine, url);
    const moved = to !== url && Array.isArray(cookies) ? { cookies: cookies.map((cookie: { host?: unknown } | null) => (typeof cookie?.host === "string" && isPlainLoopback(cookie.host) ? { ...cookie, host: hostOf(to) } : cookie)) } : {};
    // The window finds the machine's address itself, as for a page of the person's.
    return { ...call, args: { ...call.args, url: to, ...moved }, ...(call.tool === "open_tab" && call.page && { page: { ...call.page, url } }) };
  };

  /** The person's own: a page of an agent's browser they said to open here. */
  const expected = (machine: string, call: BrowserCall): boolean => {
    if (call.tool !== "open_tab" || typeof call.args.url !== "string") return false;
    const key = `${machine}\n${siteOf(placeOf(machine, call.args.url))}`;
    const until = coming.get(key) ?? 0;
    coming.delete(key);
    return until > now();
  };

  const giveLeave = ({ machine, sessionId, workspaceId, tab, any, signsIn }: Omit<GivenLeave, "url">, site: string | null) => {
    if (site) leaves.give(machine, sessionId, workspaceId, site, any);
    if (signsIn) brings.add(`${machine}\n${sessionId}\n${site}`);
    if (tab) holds.letAct(machine, sessionId, tab);
    yeses.set(`${machine}\n${sessionId}`, now());
    look();
  };

  return {
    check,
    /** The session that has a tab, if one does. */
    sessionOn: (tab: string): string | null => holds.driveOf(tab)?.who.sessionId ?? null,
    /** A call that ran is over. A script may have been let go in a page that came up meanwhile, also when the agent has it no more. */
    ended: (machine: string, call: BrowserCall) => {
      holds.ended(call.tab);
      const who = call.tool === "browser_evaluate" && callerOf(call, now());
      if (!who) return;
      noteScript(call.tab, machine, who);
      if (!isLocked(call.tab)) scripts.clean(call.tab);
    },
    leases: (machine: string, leases: readonly Lease[]) => {
      const before = new Set(asks.list().filter((ask) => ask.machine === machine && holds.hasLeases(machine, ask.sessionId)).map((ask) => ask.sessionId));
      holds.set(machine, leases);
      // Its turn ended, and with it what it asked.
      asks.drop((ask) => ask.machine === machine && before.has(ask.sessionId) && !holds.hasLeases(machine, ask.sessionId));
    },
    lost: (machine: string) => {
      asks.drop((ask) => ask.machine === machine);
      holds.lost(machine);
    },
    seenBy: leaves.seenBy,
    isTaken: holds.isTaken,
    forgetTab: (tab: string) => {
      holds.forget(tab);
      workspaces.delete(tab);
    },
    goes,
    /** Whether an agent that has a page may use a site in it: a frame it presses in, a window it opens. One that is the person's asks nobody. */
    mayUse: (tab: string, place: Place): boolean => {
      const drive = driverOf(tab);
      return !drive || mayBe(drive.machine, drive.who, drive.workspaceId, place);
    },
    /** A page with a script an agent left goes elsewhere with nobody pressing in it. The agent has no more say there. */
    strays: (tab: string, url: string): boolean => {
      const left = isLocked(tab) ? undefined : scripts.of(tab);
      return left !== undefined && siteOf(url) !== left.site;
    },
    hasScript: scripts.has,
    /** The machine of the agent that has a page, or left a script there, if `reached` is not that same one. */
    strangerTo: (tab: string, reached: string | null): string | null => {
      const machine = (isLocked(tab) ? holds.driveOf(tab)?.machine : undefined) ?? scripts.of(tab)?.machine ?? LOCAL;
      return machine === LOCAL || (reached !== null && reached === aliasOf(machine)) ? null : machine;
    },
    scripted: scripts.tabs,
    /** The person pressed Allow on what a crewd asked. */
    allow: ({ url, ...given }: GivenLeave): boolean => {
      const site = siteOf(placeOf(given.machine, url));
      if (!site) return false;
      giveLeave(given, site);
      return true;
    },
    /** The person said no to what a crewd asked. */
    refuse: ({ url, kin, ...no }: RefusedLeave) => {
      const site = siteOf(placeOf(no.machine, url));
      if (site) asks.refuse({ ...no, site, tab: null, why: "site" }, kin);
    },
    /** The person wrote to these sessions: a no they had there is over. */
    wrote: asks.wrote,
    /** The person pressed on a card of main's own, or the window could not show it. */
    answer: (id: string, answer: LeaveAnswer | "unknown"): boolean => {
      const ask = asks.get(id);
      if (!ask) return false;
      if (answer === "allow" || answer === "any") giveLeave({ ...ask, any: answer === "any" }, ask.why === "used" ? null : ask.site);
      return asks.answer(id, answer);
    },
    expect: (machine: string, url: string) => {
      const site = siteOf(placeOf(machine, url));
      if (site) coming.set(`${machine}\n${site}`, now() + COMING_MS);
    },
    /** The person's word on a tab an agent uses. What its crewd makes of it changes nothing. */
    act: (tab: string, act: HoldAct): boolean => {
      if (act === "reload" || act === "keep") {
        scripts.answer(tab, act === "reload");
        return true;
      }
      if (act === "back") {
        const drive = holds.back(tab);
        if (drive) void tell(drive.machine, "browser_tab_hand_back", { tab }).catch(() => {});
        return drive !== null;
      }
      if (act === "take") {
        const drive = holds.take(tab);
        if (!drive) return false;
        scripts.clean(tab);
        void tell(drive.machine, "browser_tab_take_control", { tab }).catch(() => {});
        return true;
      }
      const drive = holds.driveOf(tab);
      if (!drive) return false;
      for (const stopped of stop(drive.machine, new Set(kinOf(drive.who)))) void tell(drive.machine, "browser_tab_stop", { tab: stopped }).catch(() => {});
      return true;
    },
    /** The person takes a session's leave back: it stops everywhere. */
    revoke: (machine: string, sessionId: string) => {
      const theirs = last.find((hold) => hold.machine === machine && hold.sessionId === sessionId);
      const drive = theirs && holds.driveOf(theirs.tab);
      const tabs = stop(machine, new Set(drive ? kinOf(drive.who) : [sessionId]));
      void tell(machine, "browser_grant_revoke", { sessionId }).catch(() => {});
      for (const tab of tabs) void tell(machine, "browser_tab_stop", { tab }).catch(() => {});
    },
    /** What was given is not needed after all: its session is no more, or no longer asks. */
    forgetLeave: (machine: string, sessionId: string) => {
      leaves.drop(machine, new Set([sessionId]));
      look();
    },
    /** What ran out since it was last looked at. */
    look,
    say: (): AgentsSay => ({ holds: last, asks: asks.list(), nos: asks.nos(), leaves: leaves.list(), reloads: scripts.list() }),
    /** The person lets agents in no more: nothing they were let do is left, nor anything of the agents' in a page. What they stopped stays so. */
    shut: () => {
      leaves.clear();
      for (const kept of [yeses, brings, coming]) kept.clear();
      asks.drop(() => true);
      closePopups();
      holds.shut();
      for (const tab of scripts.tabs()) scripts.clean(tab);
      look();
    },
    /** The window went. */
    clear: () => {
      asks.drop(() => true);
      holds.clear();
      last = [];
    },
  };
}

export type Guard = ReturnType<typeof createGuard>;
