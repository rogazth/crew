import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { client } from "../lib/client";
import { getLinks, linkOf, LOCAL, onConnected, placeSession, subscribeLinks } from "../lib/client/registry";
import { CODE_MS, codeIn, INSTALL, SIGN_IN, whyEnded, whyNotInstalled, type Why } from "../lib/gitConnect";
import type { PtyExit } from "../lib/protocol";
import { wire } from "../lib/terminalWire";
import { machineName } from "./machines";
import { persist } from "./persist";

/** `asking`: for a code. `waiting`: for the person, on GitHub. `landing`: they said yes. `tool`: what failed was putting GitHub's tool there. */
export type GitConnect = { stage: "installing" | "asking" | "landing" } | { stage: "waiting"; code: string } | { stage: "failed"; why: Why; tool: boolean };

/** The connecting under way to GitHub, or how it failed, by machine: the account is the machine's own. */
export const useGitConnects = create<Record<string, GitConnect>>()(() => ({}));
const say = (envId: string, now: GitConnect) => useGitConnects.setState({ [envId]: now });
const forget = (envId: string) => useGitConnects.setState(({ [envId]: _, ...rest }) => rest, true);

/** Until GitHub answers with a code, and until its tool is there. */
const ASK_MS = 45_000;
const INSTALL_MS = 15 * 60_000;
/** The end of a program may come before the last of what it printed. */
const LAST_WORDS = 150;

type Owed = { id: string; envId: string };
/** The programs started and not known to be over: the ones of a window that closed or a machine that was off are ended when they can be. */
const useOwed = create<{ owed: Owed[]; joined: string[] }>()(persist(() => ({ owed: [] as Owed[], joined: [] as string[] }), { name: "crew:git-connect", version: 1 }));
const settle = (id: string) => useOwed.setState(({ owed }) => ({ owed: owed.filter((one) => one.id !== id) }));
/** Those of this window that go on. */
const live = new Set<string>();
const end = ({ id, envId }: Owed) =>
  client.request("pty_kill", { id }, envId).then(
    () => settle(id),
    () => {},
  );
const endLeft = (envId?: string) => {
  for (const one of useOwed.getState().owed) if (!live.has(one.id) && (!envId || one.envId === envId)) void end(one);
};
endLeft();
onConnected(endLeft);

/** How to give up what goes on, by machine. */
const leaving = new Map<string, () => void>();

addEventListener("pagehide", () => {
  for (const leave of [...leaving.values()]) leave();
});

/** Runs a program there until it ends, and answers its code: null if it is gone without one. `left`: whoever asked for it left. */
function run(envId: string, command: string[], most: number, onPrinted: (printed: string) => void): Promise<{ exit: number | null | "slow" | "left"; printed: string }> {
  return new Promise((resolve, reject) => {
    const id = `git-connect:${crypto.randomUUID()}`;
    const words = new TextDecoder();
    let printed = "";
    let over = false;
    const stop = (done: () => void, gone: boolean) => {
      if (over) return;
      over = true;
      clearTimeout(late);
      offExit();
      line.close();
      live.delete(id);
      leaving.delete(envId);
      if (gone) settle(id);
      else void end({ id, envId });
      done();
    };
    const finish = (exit: number | null | "slow" | "left", gone: boolean) => stop(() => resolve({ exit, printed }), gone);
    const ended = (code: number | null) => void setTimeout(() => finish(code, true), LAST_WORDS);
    // What it prints comes by the way to its machine.
    placeSession(id, envId);
    const line = wire(
      { id, envId, route: id },
      {
        // It is told from its start again, as after a lost connection that let some go.
        from: ({ cut }) => cut && (printed = ""),
        bytes: (bytes) => {
          printed += words.decode(bytes, { stream: true });
          onPrinted(printed);
        },
        lost: (found) => (found.is === "ended" ? ended(found.code) : finish(null, true)),
      },
    );
    const offExit = client.on("pty-exit", (payload, from) => {
      const { id: whose, code } = payload as PtyExit;
      if (whose === id && from === envId) ended(code ?? null);
    });
    const late = setTimeout(() => finish("slow", false), most);
    leaving.set(envId, () => finish("left", false));
    live.add(id);
    useOwed.setState(({ owed }) => ({ owed: [...owed, { id, envId }] }));
    line.spawn({ cwd: "", command, cols: 200, rows: 24 }).then(
      // Left while it was being started: the end asked for then may have come before it.
      () => over && void end({ id, envId }),
      (failure: unknown) => stop(() => reject(failure), false),
    );
  });
}

/** Whether GitHub's tool is there now. */
async function install(envId: string): Promise<boolean> {
  say(envId, { stage: "installing" });
  const { exit } = await run(envId, INSTALL, INSTALL_MS, () => {});
  if (exit === "left") return forget(envId), false;
  if (exit !== 0) say(envId, { stage: "failed", tool: true, why: exit === "slow" ? "slow" : whyNotInstalled(exit) });
  return exit === 0;
}

/**
 * Connects a machine to the person's GitHub, putting GitHub's tool on it first if they asked for that. `land` reads what they came for, and says
 * whether it could.
 */
export async function connectGit(envId: string, { tool = false, land }: { tool?: boolean; land: () => Promise<boolean> }) {
  const now = useGitConnects.getState()[envId];
  if (now && now.stage !== "failed") return;
  const fail = (why: Why) => say(envId, { stage: "failed", why, tool: false });
  try {
    if (tool && !(await install(envId))) return;
    say(envId, { stage: "asking" });
    let code: string | null = null;
    let unheard = false;
    const signing = run(envId, SIGN_IN, CODE_MS, (all) => {
      if (code !== null) return;
      code = codeIn(all);
      if (code !== null) say(envId, { stage: "waiting", code });
    });
    // This one's own: by the time it is late, the machine may be on another try.
    const giveUp = leaving.get(envId);
    const slow = setTimeout(() => {
      unheard = code === null;
      if (unheard) giveUp?.();
    }, ASK_MS);
    const { exit, printed } = await signing.finally(() => clearTimeout(slow));
    if (unheard) return fail("slow");
    if (exit === "left") return forget(envId);
    if (exit === "slow") return fail("expired");
    if (exit !== 0) return fail(whyEnded(exit, printed));
    say(envId, { stage: "landing" });
    if (await land()) {
      useOwed.setState(({ joined }) => ({ joined: [...new Set([...joined, envId])] }));
      forget(envId);
    } else fail("other");
  } catch (failure) {
    console.warn("git connect:", failure);
    fail("stopped");
  }
}

/** Whether its account was connected from here, and not found on it. */
export const useJoined = (envId: string): boolean => useOwed((state) => state.joined.includes(envId));

const copied = new Set<string>();
/** Whether a code is shown for the first time: only then is it put on the clipboard unasked. */
export const firstSight = (code: string): boolean => !copied.has(code) && copied.add(code) !== undefined;

/** Gives it up, and ends what runs for it; or lets go of why it failed. */
export function leaveGit(envId: string) {
  const stop = leaving.get(envId);
  if (stop) stop();
  else if (useGitConnects.getState()[envId]?.stage === "failed") forget(envId);
}

const nameAmong = (envId: string) => (getLinks().length > 1 ? machineName(envId) : null);
/** What to call the machine, where there is more than one. */
export const useNameAmong = (envId: string): string | null => useSyncExternalStore(subscribeLinks, () => nameAmong(envId));

/** Whether the machine can't be heard now. What runs there goes on. */
export const useAway = (envId: string): boolean => useSyncExternalStore(subscribeLinks, () => envId !== LOCAL && linkOf(envId)?.status !== "online");
