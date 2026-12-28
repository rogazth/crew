import type { Act } from "../lib/client/acting";
import type { TailscaleStatus, TailscaleStep } from "../lib/protocol";
import { NOBODY, useLooks, type Look } from "./looks";
import { put, useSetup } from "./tailscaleSetup";

/** Acted out: Tailscale being installed and signed in to, in the looks of Preview. Nothing is downloaded, opened or changed. */
const NONE: TailscaleStatus = { state: "missing", step: null, problem: null };
const ON_MAC = /Mac/.test(navigator.platform);
const later = (ms: number) => new Promise((next) => setTimeout(next, ms));

/** What goes on: one that is no longer it stops. */
let turn = 0;
/** It goes wrong still, once. */
let fails = false;

const say = (change: Partial<TailscaleStatus>) => put(NOBODY, { ...(useSetup.getState().of[NOBODY] ?? NONE), problem: null, ...change });

/** Goes through each for that long, unless it is left halfway. */
async function goes(steps: readonly [TailscaleStep, number][]): Promise<boolean> {
  const mine = turn;
  for (const [step, ms] of steps) {
    say({ step });
    await later(ms);
    if (mine !== turn) return false;
  }
  return true;
}

const becomes = (look: Look) => useLooks.getState().acts?.show(look);

async function installs() {
  const part = (percent: number | null): [TailscaleStep, number] => [{ kind: "downloading", percent }, 350];
  if (fails) {
    if (!(await goes([null, 12, 31].map(part)))) return;
    fails = false;
    return say({ step: null, problem: "Couldn’t download Tailscale: the connection was lost" });
  }
  const parts = [null, 9, 24, 38, 55, 71, 86, 100].map(part);
  const went = await goes(ON_MAC ? [...parts, [{ kind: "installer" }, 6000], [{ kind: "allowing" }, 4000]] : [[{ kind: "downloading", percent: null }, 700], [{ kind: "installing", asks: true }, 5000]]);
  if (!went) return;
  // It is there, and goes on to sign in within the same press: the look is the next one, and nothing of this begins again.
  useLooks.setState(({ seen }) => ({ look: "signedOut", seen: seen?.tailnet ? { ...seen, tailnet: { ...seen.tailnet, state: "signedOut" } } : seen }));
  await signsIn();
}

async function signsIn() {
  if (!(await goes([[{ kind: "connecting" }, 900]]))) return;
  say({ step: { kind: "signIn", url: "https://login.tailscale.com/a/pretend" } });
}

/** Nothing opens: it is as if one had come back from its page. */
function opened(envId: string): boolean {
  if (envId !== NOBODY) return false;
  const mine = turn;
  setTimeout(() => mine === turn && becomes("three"), 2500);
  return true;
}

export const act: Act = async (method, params, envId, ask) => {
  if (envId !== NOBODY) return ask(method, params, envId);
  const { step } = useSetup.getState().of[NOBODY] ?? NONE;
  if (method === "tailscale_cancel") {
    turn++;
    say({ step: null });
  } else if (method === "tailscale_install" && !step) void installs();
  else if (method === "tailscale_connect" && !step) {
    if (ON_MAC) await signsIn();
    else say({ step: { kind: "permission", user: "ana", ask: "dialog", command: "sudo tailscale set --operator=ana" } });
  } else if (method === "tailscale_allow") {
    // The system asks for the password meanwhile.
    await later(2500);
    await signsIn();
  }
  return useSetup.getState().of[NOBODY] ?? NONE;
};

/** How it is in one of the looks: nothing has begun. */
export function showTailscale(look: Look) {
  turn++;
  fails = look === "installFails";
  put(NOBODY, NONE);
}

useSetup.setState({ opened });
