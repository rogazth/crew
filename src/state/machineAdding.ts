import { create } from "zustand";
import { client } from "../lib/client";
import { getLinks, LOCAL, refreshRemotes } from "../lib/client/registry";
import { foundIn, nameFor, reachOf, troubleOf, type Found, type Reach, type Steps, type Trouble } from "../lib/addingMachine";
import { failureText } from "../lib/failure";
import { remotesHost } from "../lib/host";
import { PRETENDS } from "../lib/pretend";
import type { RemoteEnv } from "../lib/protocol";
import { DEFAULT_PORT, INSTALL_JOB } from "../lib/remotes";
import { shareWith } from "./machineShare";
import { putOnMachine } from "./workspaceMachines";

type Adding = {
  stage: "choose" | "setup" | "done";
  /** Null while they are looked for. */
  found: Found[] | null;
  typed: string;
  /** The one that was chosen instead of typing. */
  picked: string | null;
  port: string;
  steps: Steps;
  trouble: Trouble | null;
  /** The one that is being set up: how it is reached, as it was asked. */
  target: (Reach & { ip: string | null; name: string }) | null;
  made: RemoteEnv | null;
  name: string;
  /** What it runs, by its command. */
  agents: string[];
  /** Whether it has the list of workspaces; null while it is found out. */
  shares: boolean | null;
  /** Being saved, or put where it was wanted for. */
  ending: boolean;
  problem: string | null;
};
const FRESH: Adding = { stage: "choose", found: null, typed: "", picked: null, port: String(DEFAULT_PORT), steps: {}, trouble: null, target: null, made: null, name: "", agents: [], shares: null, ending: false, problem: null };

/** A machine on its way into Crew. */
export const useAdding = create<Adding>()(() => FRESH);
const get = useAdding.getState;
const set = useAdding.setState;

/** Which one is going: what comes of one that was left is not heard. */
let turn = 0;
let running = false;

const inCrew = () => getLinks().map(({ ssh, host }) => ({ ssh, host }));

/** Looks for the machines there are to choose from. */
export async function lookForMachines() {
  const host = remotesHost();
  if (!host) return set({ found: [] });
  const [net, hosts] = await Promise.all([host.tailnet().catch(() => null), host.sshHosts().catch(() => [])]);
  set({ found: foundIn(net?.devices ?? [], hosts, inCrew()) });
}

/** What it would go on with; null while there is nothing it could. */
export function targetIn({ typed, picked, found }: Pick<Adding, "typed" | "picked" | "found">): Adding["target"] {
  const one = found?.find(({ key }) => key === picked);
  if (one) return { ssh: one.ssh, user: one.user, sshPort: one.sshPort, ip: one.ip, name: nameFor({ ssh: one.name }) };
  const reach = reachOf(typed);
  return reach && { ...reach, ip: null, name: nameFor(reach) };
}

export const portIn = (typed: string): number | null => (/^\d+$/.test(typed) && Number(typed) > 0 && Number(typed) < 65535 ? Number(typed) : null);

/** Starts over, hearing how it goes. The answer ends it, and what is under way with it. */
export function startAdding(): () => void {
  set(FRESH, true);
  void lookForMachines();
  const stop = remotesHost()?.onProgress((step) => {
    if (step.job !== INSTALL_JOB || !running) return;
    set(({ steps }) => ({ steps: { ...steps, [step.id]: step } }));
  });
  return () => {
    stop?.();
    void stopSetup();
  };
}

async function stopSetup() {
  turn++;
  if (!running) return;
  running = false;
  await remotesHost()?.cancelInstall().catch(() => {});
}

/** What a step said comes by another way than how it all ended, and may be a moment later. */
async function heard(what: "clis" | "error") {
  const has = () => Object.values(get().steps).some(({ id, state }) => (what === "error" ? state === "error" : id === what && state === "done"));
  for (let tries = 0; tries < 10 && !has(); tries++) await new Promise((next) => setTimeout(next, 30));
}

/** Sets it up, or tries again. */
export async function setUp() {
  const host = remotesHost();
  const { stage, target: before } = get();
  const target = stage === "setup" ? before : targetIn(get());
  const port = portIn(get().port);
  if (!host || !target || port === null || running) return;
  const mine = ++turn;
  running = true;
  set({ stage: "setup", target, steps: {}, trouble: null });
  try {
    const made = await host.install({ name: target.name, ssh: target.ssh, user: target.user, port, ...(target.ip && { tailnetIp: target.ip }), ...(target.sshPort && { sshPort: target.sshPort }) });
    await heard("clis");
    if (mine !== turn) return;
    const said = get().steps.clis?.detail ?? "";
    set({ stage: "done", made, name: made.name, agents: said === "none found" ? [] : said.split(",").flatMap((one) => one.trim() || []) });
    await refreshRemotes();
    const shares = await shareWith(made.id).catch(() => false);
    if (mine === turn) set({ shares });
  } catch (failure) {
    if (mine !== turn) return;
    await heard("error");
    if (mine !== turn) return;
    const failed = Object.values(get().steps).find(({ state }) => state === "error")?.failure;
    set({ trouble: troubleOf(failed ?? { code: "other", message: failureText(failure) }) });
  } finally {
    if (mine === turn) running = false;
  }
}

/** Back to choose one. */
export async function chooseAgain() {
  await stopSetup();
  set({ stage: "choose", steps: {}, trouble: null });
}

/** Keeps its name, and puts the workspace it was wanted for on it. Whether it all went well. */
export async function endAdding(workspaceId: string | null): Promise<boolean> {
  const { made, name, shares, ending } = get();
  if (!made || ending) return false;
  set({ ending: true, problem: null });
  try {
    if (name.trim() && name.trim() !== made.name) {
      const row = { ...made, name: name.trim() };
      await client.request("remote_upsert", row, LOCAL);
      set({ made: row });
      await refreshRemotes();
    }
    if (workspaceId !== null && (shares || PRETENDS)) await putOnMachine(workspaceId, made.id);
    return true;
  } catch (failure) {
    set({ problem: failureText(failure) });
    return false;
  } finally {
    set({ ending: false });
  }
}
