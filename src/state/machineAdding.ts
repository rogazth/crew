import { create } from "zustand";
import { client } from "../lib/client";
import { getLinks, LOCAL, refreshRemotes } from "../lib/client/registry";
import { foundIn, nameFor, troubleOf, type Found, type Reach, type Steps, type Trouble } from "../lib/addingMachine";
import { failureText } from "../lib/failure";
import { remotesHost } from "../lib/host";
import { PRETENDS } from "../lib/pretend";
import type { RemoteEnv } from "../lib/protocol";
import { DEFAULT_PORT, INSTALL_JOB, type InstallStep, type Tailnet } from "../lib/remotes";
import { phonesIn } from "../lib/phones";
import { useLooks } from "./looks";
import { shareWith } from "./machineShare";
import { leavePhone } from "./phoneAdding";
import { noteTailnet } from "./phones";
import { useSettings } from "./settings";
import { putOnMachine } from "./workspaceMachines";

type Adding = {
  stage: "choose" | "setup" | "done";
  /** The person's Tailscale on this computer; null while it is looked at. */
  net: Pick<Tailnet, "state" | "account" | "message"> | null;
  /** The machines in it. */
  found: Found[];
  /** The one that was chosen: a machine by its key, a phone by its id. */
  picked: string | null;
  /** All that could be chosen, as it was last looked at. Null until there is a Tailscale to look in. */
  there: string[] | null;
  /** Those that were there as this began: one that came since is new, even where any phone gets in by now. */
  first: string[] | null;
  port: string;
  steps: Steps;
  trouble: Trouble | null;
  /** The one that is being set up: how it is reached, as it was asked. */
  target: (Reach & { ip: string; name: string; os: string }) | null;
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
const FRESH: Adding = { stage: "choose", net: null, found: [], picked: null, there: null, first: null, port: String(DEFAULT_PORT), steps: {}, trouble: null, target: null, made: null, name: "", agents: [], shares: null, ending: false, problem: null };

/** A machine on its way into Crew. */
export const useAdding = create<Adding>()(() => FRESH);
const get = useAdding.getState;
const set = useAdding.setState;

/** Which one is going: what comes of one that was left is not heard. */
let turn = 0;
let running = false;

const inCrew = () => getLinks().map(({ ssh, host }) => ({ ssh, host }));

const EVERY_MS = 4000;
const AWAY: Tailnet = { state: "missing", account: null, message: null, devices: [] };

/** Looks at the person's Tailscale and the machines in it, once. */
export async function lookForMachines() {
  const host = remotesHost();
  const { seen } = useLooks.getState();
  const failed = (failure: unknown): Tailnet => ({ ...AWAY, state: "error", message: failureText(failure) });
  const [net, hosts] = seen ? [seen.tailnet, []] : host ? await Promise.all([host.tailnet().catch(failed), host.sshHosts().catch(() => [])]) : [AWAY, []];
  if (useLooks.getState().seen !== seen || get().stage !== "choose") return;
  if (!net) return set({ net, found: [], picked: null });
  if (!seen && host) noteTailnet(net);
  const found = foundIn(net.devices, hosts, seen ? [] : inCrew());
  // A workspace is put on a machine, and never on a phone.
  const phones = useSettings.getState().errand === null ? phonesIn(net.devices) : [];
  const now = net.state === "running" ? [...found.flatMap(({ key, off }) => (off === null ? [key] : [])), ...phones.map(({ id }) => id)] : null;
  set(({ picked, there, first }) => ({
    net: { state: net.state, account: net.account, message: net.message },
    found,
    there: now,
    first: first ?? now,
    // One that was waited for is the one, once it comes.
    picked: now?.find((id) => id === picked) ?? (there && now?.find((id) => !there.includes(id))) ?? null,
  }));
}

/** Looks again and again, for what is missing is done elsewhere: in Tailscale, or on the machine that is to come. */
function keepLooking(): () => void {
  let timer: ReturnType<typeof setTimeout>;
  let left = false;
  const look = async () => {
    if (get().stage === "choose") await lookForMachines();
    if (!left) timer = setTimeout(look, EVERY_MS);
  };
  void look();
  const other = useLooks.subscribe(({ look, seen }, before) => {
    if (look !== before.look) {
      // What was on its way was on its way there.
      leavePhone();
      void stopSetup();
      set(({ net, found }) => ({ ...FRESH, net, found }), true);
    }
    if (seen !== before.seen) void lookForMachines();
  });
  return () => {
    left = true;
    clearTimeout(timer);
    other();
  };
}

/** What acts it out, while the machines are looked at another way. */
const actsNow = () => (useLooks.getState().seen ? useLooks.getState().acts : null);

/** What it would go on with; null while there is nothing it could. */
export function targetIn({ picked, found }: Pick<Adding, "picked" | "found">): Adding["target"] {
  const one = found?.find(({ key }) => key === picked);
  return one ? { ssh: one.ssh, user: one.user, sshPort: one.sshPort, ip: one.ip, os: one.os, name: nameFor({ ssh: one.name }) } : null;
}

export const portIn = (typed: string): number | null => (/^\d+$/.test(typed) && Number(typed) > 0 && Number(typed) < 65535 ? Number(typed) : null);

/** Starts over, hearing how it goes. The answer ends it, and what is under way with it. */
export function startAdding(): () => void {
  set(FRESH, true);
  const rest = keepLooking();
  const stop = remotesHost()?.onProgress((step) => {
    if (step.job === INSTALL_JOB && running) hear(step);
  });
  return () => {
    rest();
    stop?.();
    leavePhone();
    void stopSetup();
  };
}

const hear = (step: InstallStep) => set(({ steps }) => ({ steps: { ...steps, [step.id]: step } }));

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
  const acts = actsNow();
  const { stage, target: before } = get();
  const target = stage === "setup" ? before : targetIn(get());
  const port = portIn(get().port);
  if ((!host && !acts) || !target || port === null || running) return;
  const mine = ++turn;
  running = true;
  set({ stage: "setup", target, steps: {}, trouble: null });
  try {
    const made = acts
      ? await acts.install(target, (step) => mine === turn && hear(step))
      : await host!.install({ name: target.name, ssh: target.ssh, user: target.user, port, tailnetIp: target.ip, ...(target.sshPort && { sshPort: target.sshPort }) });
    await heard("clis");
    if (mine !== turn) return;
    const said = get().steps.clis?.detail ?? "";
    set({ stage: "done", made, name: made.name, agents: said === "none found" ? [] : said.split(",").flatMap((one) => one.trim() || []) });
    if (acts) return set({ shares: true });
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
  const acts = actsNow();
  if (acts) return acts.machine(made.id, { name: name.trim() || made.name });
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
