/**
 * This window as the browser host of its own crewd and of every machine in its address book. Each gets a link of its
 * own; over it main says which pages there are in the workspaces it shares with that machine, and takes only calls on
 * those.
 *
 * What a machine hears of a page is that there is one. Its address and title go only with leave to use its site
 * (leaves.ts), and to the machine that has it: which workspaces are a machine's is that machine's own word. A private page
 * is told to none, so none reaches it.
 */

import type { ShownPages } from "../../src/lib/browser/bridge";
import { originOf } from "../../src/lib/browser/permissions";
import type { BrowserHostPage, Workspace } from "../../src/lib/protocol";
import type { AgentTools, BrowserCall, Content } from "./agent-tools";
import type { Guard } from "./guard";
import { linkBrowserHost, type DaemonInfo, type HostLink, type Hello } from "./host-link";

/** The window's own crewd, by the name it has in the window (src/lib/client/route.ts). */
export const LOCAL = "local";

export type Machine = { id: string; name: string; url: string; token: string };

/** What one machine may drive: its workspaces, the tabs main told it of, and the ones it opened. */
export type Scope = {
  machine: string;
  workspaces: ReadonlySet<string>;
  pages: ReadonlyMap<string, ShownPage>;
  /** And by which session: null for one the person asked for. */
  opened: Map<string, string | null>;
};
export type ShownPage = ShownPages["pages"][number];

/** The workspace a strip belongs to: `<workspace>` or `<workspace>@<worktree path>`. */
export function workspaceOf(context: string): string {
  const at = context.indexOf("@");
  return at === -1 ? context : context.slice(0, at);
}

/** `browser:<uuid>`, as a crewd names the tab it opens. */
const TAB = /^browser:[A-Za-z0-9-]{1,64}$/;

const notHere = (tab: string) => `There is no tab ${tab} in this workspace. list_tabs shows the ones there are.`;

/**
 * The call as it may run, or why it may not. A known tab's page is the
 * window's word on it, not the machine's. `taken` is whether a tab id is in
 * use here already: a machine may not open a "new" tab under an id that is
 * someone else's.
 */
export function gateCall(call: BrowserCall, scope: Scope, taken: (tab: string) => boolean, shown: (workspaceId: string) => boolean): BrowserCall | string {
  const context = call.page?.context ?? "";
  // One the window does not have would open a page nobody sees.
  const placed = context !== "" && scope.workspaces.has(workspaceOf(context)) && shown(workspaceOf(context));
  if (call.tool === "open_tab") {
    if (!placed || !TAB.test(call.tab) || taken(call.tab)) return notHere(call.tab);
    return { ...call, page: { ...call.page!, machine: scope.machine } };
  }
  const page = scope.pages.get(call.tab);
  if (page) return { ...call, page: { context: page.context, url: page.url, title: page.title } };
  return scope.opened.has(call.tab) && placed ? call : notHere(call.tab);
}

/** What a machine hears of a page. Of one the person took, only the site: an address can hold a sign-in's code, and a title what they do there. */
export function pageAsTold({ pageId, context, url, title }: ShownPage, seenBy: string[], isTaken: boolean): BrowserHostPage {
  if (seenBy.length === 0) return { pageId, context, seenBy, url: "", title: "" };
  return isTaken ? { pageId, context, seenBy, url: originOf(url) ?? "", title: "(the user has it)" } : { pageId, context, seenBy, url, title };
}

/** Milliseconds between dials of a machine that does not answer: 1 s, 2, 4, 8, then 15. */
export function remoteBackoff(attempt: number): number {
  return Math.min(15_000, 1000 * 2 ** Math.max(0, Math.min(attempt - 1, 4)));
}

type Options = {
  tools: AgentTools;
  hello: Hello;
  /** Where the window's own crewd is now. */
  local: () => DaemonInfo | null;
  /** The address book, with each machine's address and token. */
  machines: () => Promise<Machine[]>;
  /** Whether a tab id is a live page's here. */
  live: (tab: string) => boolean;
  /** What the person allowed, which every call is held to. */
  guard: Guard;
  /** Sees what is on the clipboard, after an agent did something. */
  look: () => Promise<void>;
  /** What a far machine's answer becomes before it is sent back. */
  shrink?: (result: Content[]) => Content[];
  /** A machine just registered: tell it whether the user is here. */
  onReady?: (link: HostLink) => void;
};

type Entry = {
  link: HostLink;
  /** Where it is dialed, to tell when that changes. */
  at: string;
  scope: Scope;
  /** What it was last told, to skip sending the same list again. */
  sent: string | null;
  timer?: ReturnType<typeof setTimeout> | undefined;
};

const SYNC_MS = 250;
const MACHINES_MS = 15_000;

export function startMachineHosts(options: Options) {
  const entries = new Map<string, Entry>();
  let pages: readonly ShownPage[] = [];
  let workspaces: ReadonlySet<string> = new Set();
  const { guard } = options;
  let stopped = false;

  /** What a machine is told of its pages now. */
  const toldOf = ({ scope }: Entry): BrowserHostPage[] =>
    [...scope.pages.values()].map((page) => pageAsTold(page, guard.seenBy(scope.machine, workspaceOf(page.context), page.url), guard.isTaken(page.pageId)));

  const sync = async (entry: Entry) => {
    entry.timer = undefined;
    if (!entry.link.ready()) return;
    try {
      const theirs = await entry.link.request<Workspace[]>("workspace_list");
      const ids = new Set(theirs.map((workspace) => workspace.id));
      const mine = pages.filter((page) => ids.has(workspaceOf(page.context)));
      entry.scope.workspaces = ids;
      entry.scope.pages = new Map(mine.map((page) => [page.pageId, page]));
      await say(entry);
    } catch {
      // Down, or going down: the next registration sends it all again.
    }
  };

  const say = async (entry: Entry) => {
    const told = toldOf(entry);
    const body = JSON.stringify(told);
    if (body === entry.sent) return;
    entry.sent = body;
    await entry.link.request("browser_host_pages", { pages: told }).catch((error: unknown) => {
      entry.sent = null;
      throw error;
    });
  };

  const soon = (entry: Entry) => {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => void sync(entry), SYNC_MS);
  };

  const open = (machine: string, at: string, info: () => DaemonInfo | null): Entry => {
    const entry: Entry = {
      at,
      scope: { machine, workspaces: new Set(), pages: new Map(), opened: new Map() },
      sent: null,
      link: null as unknown as HostLink,
    };
    const inUse = (tab: string) => options.live(tab) || pages.some((page) => page.pageId === tab) || heldElsewhere(tab, entry);
    entry.link = linkBrowserHost({
      info,
      tools: options.tools,
      hello: options.hello,
      ...(machine !== LOCAL && { backoff: remoteBackoff }),
      onLeases: (leases) => guard.leases(machine, leases),
      onLost: () => guard.lost(machine),
      onEnd: (call) => {
        guard.ended(machine, call);
        void options.look();
      },
      gate: async (call, asking, signal) => {
        const look = () => gateCall(call, entry.scope, inUse, (id) => workspaces.has(id));
        let gated = look();
        if (typeof gated === "string") {
          // What main knows may be behind: a workspace made a moment ago, or a call that came in before the first
          // report. Looked up again once before saying no.
          await sync(entry);
          gated = look();
        }
        if (typeof gated === "string") return gated;
        const { opened } = entry.scope;
        const isOwn = (who: { sessionId: string }) => opened.get(call.tab) === who.sessionId;
        const passed = await guard.check(machine, gated, workspaceOf(gated.page?.context ?? ""), isOwn, asking, signal);
        if (typeof passed === "string" || call.tool !== "open_tab") return passed;
        // Another may have taken the name while the person was asked.
        if (typeof look() === "string") return notHere(call.tab);
        opened.set(call.tab, guard.sessionOn(call.tab));
        return passed;
      },
      ...(machine !== LOCAL && options.shrink && { shrink: options.shrink }),
      onReady: () => {
        // A new connection is a new host to crewd: it starts with no pages.
        entry.sent = null;
        void sync(entry);
        options.onReady?.(entry.link);
      },
    });
    return entry;
  };

  /** A tab another machine opened is not this one's to open again. */
  const heldElsewhere = (tab: string, asking: Entry) =>
    [...entries.values()].some((other) => other !== asking && (other.scope.opened.has(tab) || other.scope.pages.has(tab)));

  const drop = (id: string, entry: Entry) => {
    clearTimeout(entry.timer);
    entry.link.stop();
    entries.delete(id);
  };

  const refresh = async () => {
    const list = await options.machines().catch(() => null);
    if (!list || stopped) return;
    const wanted = new Map(list.map((machine) => [machine.id, machine]));
    for (const [id, entry] of entries) {
      const next = wanted.get(id);
      if (id !== LOCAL && (!next || entry.at !== `${next.url} ${next.token}`)) drop(id, entry);
    }
    for (const [id, machine] of wanted) if (!entries.has(id)) entries.set(id, open(id, `${machine.url} ${machine.token}`, () => machine));
  };

  entries.set(LOCAL, open(LOCAL, LOCAL, options.local));
  void refresh();
  const poll = setInterval(() => void refresh(), MACHINES_MS);

  const others = () => [...entries].flatMap(([id, entry]) => (id === LOCAL ? [] : [entry]));
  return {
    /** What the window shows now. Each machine hears its own part, and at once of a tab that was closed: no agent's next call brings it back. */
    setPages: ({ pages: next, workspaces: shown }: ShownPages) => {
      workspaces = new Set(shown);
      const kept = new Set(next.map((page) => page.pageId));
      const closed = pages.filter((page) => !kept.has(page.pageId));
      pages = next;
      for (const { pageId } of closed) guard.forgetTab(pageId);
      for (const entry of entries.values()) {
        const { scope, link } = entry;
        const gone = closed.map((page) => page.pageId).filter((tab) => scope.pages.has(tab) || scope.opened.has(tab));
        if (gone.length > 0) {
          for (const tab of gone) scope.opened.delete(tab);
          scope.pages = new Map([...scope.pages].filter(([tab]) => !gone.includes(tab)));
          // The list first: with the tab still in it, a call that comes in between would take the tab again.
          void say(entry).catch(() => {});
          for (const tab of gone) void link.request("browser_tab_closed", { tab }).catch(() => {});
        }
        soon(entry);
      }
    },
    /** Leave was given or is over: each machine is told what it may know now. */
    sayPages: () => {
      for (const entry of entries.values()) if (entry.link.ready()) void say(entry).catch(() => {});
    },
    tell: (machine: string, method: string, params: object): Promise<unknown> =>
      entries.get(machine)?.link.request(method, params) ?? Promise.reject(new Error("That machine is gone")),
    /** The address book may have changed. */
    refresh: () => void refresh(),
    links: (): HostLink[] => [...entries.values()].map((entry) => entry.link),
    pause: () => {
      for (const entry of others()) entry.link.pause();
    },
    redial: () => {
      for (const entry of others()) entry.link.redial();
    },
    stop: () => {
      stopped = true;
      clearInterval(poll);
      for (const [id, entry] of entries) drop(id, entry);
    },
  };
}
