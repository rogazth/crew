/**
 * The pages an agent ran a script of its own in. What a script leaves behind goes on after the agent is stopped (a timer, a listener on a
 * password field), and nothing tells it from the page's own: the page is loaded again. Until another document is there it hears nothing of
 * the person's and sends nothing. One with something written in it waits for the person to say.
 */

import type { WebContents } from "electron";
import type { Reload } from "../../src/lib/browser/bridge";
import { stayInstead } from "./leave";

type Options = {
  guestOf: (tab: string) => WebContents | null;
  /** Whether something was written in the page as it is. */
  isTyped: (guest: WebContents) => boolean;
  /** Whether the page came of a form that was sent: asked for again as it was, the form would be sent again. */
  wasPosted: (guest: WebContents) => boolean;
  /** The windows of the page a script that ran in these origins gets into, whoever opened them, and from there back into the page. */
  hasPopups: (guest: WebContents, origins: ReadonlySet<string>) => boolean;
  closePopups: (guest: WebContents, origins: ReadonlySet<string>) => void;
  /** Keeps the person's keys, pointer and clipboard from the page, what the page would send, and its windows from where scripts ran, until it is let be. */
  shut: (guest: WebContents, ran: ReadonlySet<string> | null) => void;
  changed: () => void;
};

/** Who left one, and the site and workspace it had leave for. */
export type Left = { machine: string; name: string; sessions: ReadonlySet<string>; workspaceId: string; site: string | null };
type Ran = Left & { guest: WebContents; origins: ReadonlySet<string>; state: "runs" | Reload["state"] };

/** Without its fragment, an address is a new document even when it is the page's own. */
const plain = (url: string) => url.split("#")[0]!;
/** What Chromium says of a load that another took the place of, or that was called off. */
const ABORTED = -3;

export function createScripts({ guestOf, isTyped, wasPosted, hasPopups, closePopups, shut, changed }: Options) {
  /** By tab, for as long as that page is there, or a window of its that can get into the next. */
  const ran = new Map<string, Ran>();
  const watched = new WeakSet<WebContents>();

  const to = (one: Ran, state: Ran["state"]) => {
    one.state = state;
    shut(one.guest, state === "asks" || state === "loads" ? one.origins : null);
    changed();
  };
  const gone = (guest: WebContents, whole = false) => {
    for (const [tab, one] of ran) {
      if (one.guest !== guest) continue;
      // One came back to it as it went: it may be in the new document already.
      if (!whole && one.state === "loads" && hasPopups(guest, one.origins)) {
        load(one, true);
        continue;
      }
      if (!guest.isDestroyed()) shut(guest, null);
      if (!whole && (one.state === "runs" || one.state === "left") && hasPopups(guest, one.origins)) continue;
      ran.delete(tab);
      changed();
    }
  };
  const load = (one: Ran, whatever: boolean) => {
    const { guest } = one;
    to(one, "loads");
    closePopups(guest, one.origins);
    stayInstead(guest, whatever ? null : () => to(one, "asks"));
    if (wasPosted(guest)) void guest.loadURL(plain(guest.getURL())).catch(() => {});
    else guest.reload();
  };

  return {
    /** One runs, or ran: a page that comes up meanwhile has it too. */
    note: (tab: string, left: Left) => {
      const guest = guestOf(tab);
      if (!guest) return;
      const before = ran.get(tab);
      const origins = new Set(before?.guest === guest ? before.origins : []).add(guest.mainFrame.origin);
      ran.set(tab, { ...left, guest, origins, state: before?.guest === guest && before.state !== "left" ? before.state : "runs" });
      if (watched.has(guest)) return;
      watched.add(guest);
      guest.on("did-navigate", () => gone(guest));
      guest.on("did-fail-load", (_event, code, _text, _url, isMainFrame) => {
        if (!isMainFrame) return;
        if (code !== ABORTED) return gone(guest);
        // The old document is still the one there.
        for (const one of ran.values()) if (one.guest === guest && one.state === "loads") to(one, "asks");
      });
      guest.once("destroyed", () => gone(guest, true));
    },
    has: (tab: string): boolean => ran.has(tab),
    of: (tab: string): Left | undefined => ran.get(tab),
    /** The person took a tab back, its agent let go of it, or the leave it ran by is over: its page starts again, or they are asked. */
    clean: (tab: string) => {
      const one = ran.get(tab);
      if (!one || one.guest !== guestOf(tab) || one.state === "asks" || one.state === "loads") return;
      if (!isTyped(one.guest)) return load(one, false);
      to(one, "asks");
      closePopups(one.guest, one.origins);
    },
    /** The tabs these sessions left one in, held or not. */
    tabsOf: (machine: string, sessions: ReadonlySet<string>): string[] => [...ran].flatMap(([tab, one]) => (one.machine === machine && [...one.sessions].some((id) => sessions.has(id)) ? [tab] : [])),
    /** Those that run and nobody has said anything of. */
    running: (): [string, Left][] => [...ran].filter(([, { state }]) => state === "runs"),
    answer: (tab: string, reload: boolean) => {
      const one = ran.get(tab);
      if (!one || one.guest.isDestroyed()) return;
      if (reload) load(one, true);
      else if (one.state === "asks") to(one, "left");
    },
    list: (): Reload[] => [...ran].flatMap(([tab, { name, state }]) => (state === "runs" ? [] : [{ tab, name, state }])),
    tabs: (): string[] => [...ran.keys()],
  };
}

export type Scripts = ReturnType<typeof createScripts>;
