/**
 * Which tabs agents use, as main itself sees it: from the calls that ran there, whoever says what of leases. And what the person said of
 * those tabs, which stands until they say otherwise: a machine that is slow, or does not listen, does nothing more to a tab that was
 * taken from it.
 */

import type { BrowserHold } from "../../src/lib/browser/bridge";
import type { BrowserLease } from "../../src/lib/protocol";
import { STOPPED } from "./agent-tools";
import { kinOf, type Who } from "./leaves";

export type Lease = Pick<BrowserLease, "tab" | "holder" | "sessionId">;

/** What an agent hears of a tab the person took. */
export const IN_CONTROL = "The user has control of this tab. You can neither use nor read it until they hand it back.";

/** What reads a page and changes nothing in it. Whatever is not here acts on it. */
const READS = new Set(["browser_snapshot", "browser_screenshot", "browser_wait_for", "browser_console", "browser_network"]);
export const acts = (tool: string): boolean => !READS.has(tool);

/** A tab its crewd says nothing of is let go of this long after its last call: as long as crewd's own leases last. */
export const QUIET_MS = 120_000;
/** The person is using a page they pressed or typed in this recently. */
export const IN_USE_MS = 60_000;

type Drive = { machine: string; who: Who; acting: boolean; leased: boolean; last: number };

type Options = {
  /** The tabs in use changed. */
  onChange: (holds: BrowserHold[]) => void;
  /** Ends what runs on a tab, saying why. */
  end: (tab: string, why: string) => void;
  /** When the person last pressed or typed in the tab's page. */
  usedAt: (tab: string) => number;
  now?: () => number;
};

export function createHolds({ onChange, end, usedAt, now = Date.now }: Options) {
  const byMachine = new Map<string, readonly Lease[]>();
  const drives = new Map<string, Drive>();
  /** The tabs the person took back, and when: theirs until they hand them back, or let an agent act there again. */
  const taken = new Map<string, number>();
  /** The last yes to act in a tab, by tab and session. */
  const yeses = new Map<string, number>();
  let quiet: ReturnType<typeof setTimeout> | undefined;

  const yesKey = (machine: string, tab: string, sessionId: string) => `${tab}\n${machine}\n${sessionId}`;

  const settle = () => {
    clearTimeout(quiet);
    const waits = [...drives.values()].filter(({ leased }) => !leased).map(({ last }) => last + QUIET_MS - now());
    if (waits.length > 0) quiet = setTimeout(sweep, Math.max(1000, Math.min(...waits)));
    onChange([...drives].map(([tab, { machine, who, acting }]) => ({ tab, machine, holder: who.name, sessionId: who.sessionId, acting, control: taken.has(tab) })));
  };
  const letGo = (tabs: string[]) => {
    for (const tab of tabs) drives.delete(tab);
    // Whether or not it has a page yet: one that is on its way for a call is stopped too.
    for (const tab of tabs) end(tab, STOPPED);
    settle();
  };
  const sweep = () => {
    const gone = [...drives].flatMap(([tab, { leased, last }]) => (!leased && last + QUIET_MS <= now() ? [tab] : []));
    letGo(gone);
  };

  return {
    /** A machine's whole list of leases: a tab it had there and has no more is let go of. */
    set: (machine: string, leases: readonly Lease[]) => {
      byMachine.set(machine, leases);
      const gone: string[] = [];
      for (const [tab, drive] of drives) {
        if (drive.machine !== machine) continue;
        const mine = leases.some((lease) => lease.tab === tab && lease.sessionId === drive.who.sessionId);
        if (mine) drive.leased = true;
        else if (drive.leased) gone.push(tab);
      }
      letGo(gone);
    },
    /** It cannot be reached: nothing of its agents' runs on. */
    lost: (machine: string) => {
      byMachine.delete(machine);
      letGo([...drives].flatMap(([tab, drive]) => (drive.machine === machine ? [tab] : [])));
    },
    leaseOf: (machine: string, tab: string): Lease | undefined => byMachine.get(machine)?.find((lease) => lease.tab === tab),
    hasLeases: (machine: string, sessionId: string): boolean => byMachine.get(machine)?.some((lease) => lease.sessionId === sessionId) ?? false,

    /** A call it may make is about to run on a tab. */
    begin: (machine: string, who: Who, tab: string, acting: boolean) => {
      const before = drives.get(tab);
      const same = before?.machine === machine && before.who.sessionId === who.sessionId;
      const leased = byMachine.get(machine)?.some((lease) => lease.tab === tab && lease.sessionId === who.sessionId) ?? false;
      drives.set(tab, { machine, who, acting: acting || (same && before.acting), leased, last: now() });
      settle();
    },
    /** It ended: the time a tab stays its own without a lease is counted from here. */
    ended: (tab: string) => {
      const drive = drives.get(tab);
      if (drive) drive.last = now();
    },

    /** Why a call may not run in a tab now, whatever leave its session has. */
    refuses: (machine: string, who: Who, tab: string): string | null => {
      const drive = drives.get(tab);
      if (drive && (drive.machine !== machine || drive.who.sessionId !== who.sessionId))
        return `Tab ${tab} is in use by ${drive.who.name}${drive.machine === machine ? "" : ", on another machine"}; use another tab or wait`;
      return drive && taken.has(tab) ? IN_CONTROL : null;
    },
    /** Whether a call needs the person's yes for that tab: they took it back, or it would act where they are now. */
    needsYes: (machine: string, who: Who, tab: string, acting: boolean): boolean => {
      const yes = yeses.get(yesKey(machine, tab, who.sessionId)) ?? -Infinity;
      if ((taken.get(tab) ?? -Infinity) > yes) return true;
      const used = usedAt(tab);
      return acting && used > yes && now() - used < IN_USE_MS;
    },
    /** The person took it, and has not handed it back. */
    isTaken: (tab: string): boolean => taken.has(tab),
    /** The person said it may use it. */
    letAct: (machine: string, sessionId: string, tab: string) => {
      yeses.set(yesKey(machine, tab, sessionId), now());
      if (!drives.has(tab)) taken.delete(tab);
    },

    /** The person takes a tab from who uses it. */
    take: (tab: string): Drive | null => {
      const drive = drives.get(tab);
      if (!drive) return null;
      taken.set(tab, now());
      end(tab, IN_CONTROL);
      settle();
      return drive;
    },
    back: (tab: string): Drive | null => {
      const drive = drives.get(tab);
      if (!drive || !taken.delete(tab)) return null;
      yeses.set(yesKey(drive.machine, tab, drive.who.sessionId), now());
      settle();
      return drive;
    },
    driveOf: (tab: string): Drive | null => drives.get(tab) ?? null,
    /** Every tab of these sessions is the person's again. Which they were. */
    stop: (machine: string, sessions: ReadonlySet<string>): string[] => {
      const theirs = [...drives].flatMap(([tab, drive]) => (drive.machine === machine && kinOf(drive.who).some((id) => sessions.has(id)) ? [tab] : []));
      for (const tab of theirs) taken.set(tab, now());
      letGo(theirs);
      return theirs;
    },
    /** A tab that was closed takes with it all that was said of it. */
    forget: (tab: string) => {
      taken.delete(tab);
      for (const key of yeses.keys()) if (key.startsWith(`${tab}\n`)) yeses.delete(key);
    },
    /** The person lets agents in no more: every tab is let go of, and the yeses to act in one are over. */
    shut: () => {
      byMachine.clear();
      yeses.clear();
      letGo([...drives.keys()]);
    },
    /** The window goes: nothing is in use, and what the person said stays. */
    clear: () => {
      clearTimeout(quiet);
      byMachine.clear();
      drives.clear();
    },
  };
}

export type Holds = ReturnType<typeof createHolds>;
