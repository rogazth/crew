import type { Act } from "../lib/client/acting";
import { knows, linkOf } from "../lib/client/registry";
import { remotesHost } from "../lib/host";
import { ON_PHONE } from "../lib/phoneHost";
import type { PhoneNeed, PhoneStatus } from "../lib/protocol";
import { usePhone } from "./phone";
import { NOBODY, useLooks, type Look } from "./looks";

/**
 * Acted out: the person's phone on a machine whose Crew is from before that, and in the looks of Preview. Nothing is turned on, off or changed in
 * Tailscale; how it is there is only read.
 */
type Acting = { status: PhoneStatus; /** What is in the way still, in its order. */ needs: PhoneNeed[]; turn: number };
const all = new Map<string, Acting>();
/** What someone would be doing in the page that opened. */
let coming: ReturnType<typeof setTimeout> | undefined;

const OFF: PhoneStatus = { on: false, ready: false, busy: false, address: null, account: null, needs: null, problem: null };
const SAMPLE = { address: "https://this-mac.tail1a2b.ts.net", account: "ana@example.com" };
const KEPT = "crew:pretend-phone:";
const later = (ms: number) => new Promise((next) => setTimeout(next, ms));

const actingOf = (envId: string): Acting => {
  const found = all.get(envId);
  if (found) return found;
  // Seen on the phone, it is on. Elsewhere it is as it was left.
  const kept = envId === NOBODY ? null : localStorage.getItem(KEPT + envId);
  const fresh = { status: ON_PHONE ? { ...OFF, on: true, ready: true, address: window.location.origin } : kept ? (JSON.parse(kept) as PhoneStatus) : OFF, needs: [], turn: 0 };
  all.set(envId, fresh);
  return fresh;
};

function say(envId: string, change: Partial<PhoneStatus>): PhoneStatus {
  const acting = actingOf(envId);
  acting.status = { ...acting.status, ...change };
  usePhone.setState(({ of }) => ({ of: { ...of, [envId]: acting.status } }));
  if (envId !== NOBODY && acting.status.ready) localStorage.setItem(KEPT + envId, JSON.stringify(acting.status));
  return acting.status;
}

/** As it is found in this computer's Tailscale, where that can be read. */
async function begins(envId: string): Promise<{ address: string; account: string | null; needs: PhoneNeed[] }> {
  if (envId === NOBODY) return { ...SAMPLE, needs: actingOf(envId).needs };
  const net = await remotesHost()?.tailnet().catch(() => null);
  const own = net?.devices.find(({ self }) => self);
  return {
    address: own?.dns ? `https://${own.dns}` : SAMPLE.address,
    account: net?.account ?? SAMPLE.account,
    needs: net?.state === "missing" ? [{ kind: "install" }] : net?.state === "stopped" ? [{ kind: "connect" }] : [],
  };
}

/** Goes on to what is in the way next, or to its end. */
async function goOn(envId: string) {
  const acting = actingOf(envId);
  const mine = ++acting.turn;
  const { address, account } = await begins(envId);
  await later(envId === NOBODY && useLooks.getState().look === "code" ? 5000 : 1300);
  if (mine !== acting.turn) return;
  const [next = null] = acting.needs;
  if (next) return void say(envId, { busy: false, needs: next, account: ["https", "taken", "page"].includes(next.kind) ? account : null });
  say(envId, { busy: false, ready: true, needs: null, address, account });
}

/** What was asked of the person was done, wherever it is done. */
function given(envId: string) {
  const done = actingOf(envId).needs.shift();
  // Turned on, it is the code that is awaited.
  say(envId, { busy: true, ...(done?.kind === "https" && { needs: null }) });
  void goOn(envId);
}

async function on(envId: string) {
  const acting = actingOf(envId);
  say(envId, { on: true, busy: true, problem: null });
  if (envId !== NOBODY) acting.needs = (await begins(envId)).needs;
  void goOn(envId);
}

export const act: Act = async (method, params, envId, ask) => {
  const id = envId!;
  if (id !== NOBODY && knows(id, method)) {
    try {
      return await ask(method, params, id);
    } catch (failure) {
      if (knows(id, method) || linkOf(id)?.version === null) throw failure;
    }
  }
  if (method === "phone_on") await on(id);
  else if (method === "phone_allow") {
    say(id, { busy: true });
    // As long as a password takes.
    setTimeout(() => given(id), 2500);
  } else if (method !== "phone_status") given(id);
  return actingOf(id).status;
};

const HTTPS: PhoneNeed = { kind: "https", url: "https://login.tailscale.com/f/serve?node=nCr3wPh0n3" };
/** What it runs into once it is turned on, in the looks where something is missing. */
const NEEDS: Partial<Record<Look, PhoneNeed[]>> = {
  https: [HTTPS],
  permission: [{ kind: "permission", user: "ana", ask: "dialog", command: "sudo tailscale set --operator=ana" }],
};

/** How it is in one of the looks. */
export function showPhone(look: Look) {
  if (look === "real") return;
  const acting = actingOf(NOBODY);
  acting.turn++;
  acting.needs = [...(NEEDS[look] ?? [])];
  clearTimeout(coming);
  say(NOBODY, OFF);
}

/** Another machine serves it: its new address, if it is on. Only in a look, for that address is of nobody. */
export function movePhone(name: string): string | null {
  if (useLooks.getState().look === "real" || !actingOf(NOBODY).status.ready) return null;
  return say(NOBODY, { address: `https://${name}.tail1a2b.ts.net` }).address;
}

/** A page of Tailscale was to be opened: here it is as if what it is for were done in it, in the time that takes. */
function opened(envId: string): boolean {
  if (envId !== NOBODY && knows(envId, "phone_status")) return false;
  clearTimeout(coming);
  coming = setTimeout(() => given(envId), actingOf(envId).needs[0]?.kind === "https" ? 4500 : 900);
  return true;
}

usePhone.setState({ opened });
