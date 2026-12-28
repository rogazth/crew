import type { Act } from "../lib/client/acting";
import { knows, linkOf } from "../lib/client/registry";
import { remotesHost } from "../lib/host";
import { ON_PHONE } from "../lib/phoneHost";
import { phonesIn, thisPhone, type Phone } from "../lib/phones";
import type { PhoneNeed, PhoneStatus } from "../lib/protocol";
import { usePhone } from "./phone";
import { NOBODY, useLooks, type Look } from "./looks";

/**
 * Acted out: the person's phone on a machine whose Crew is from before that, and in the looks of Preview. Nothing is turned on, off or changed in
 * Tailscale; how it is there is only read.
 */
type Acting = { status: PhoneStatus; /** What is in the way still, in its order. */ needs: PhoneNeed[]; turn: number };
const all = new Map<string, Acting>();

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
  if (envId !== NOBODY && !acting.status.on) localStorage.removeItem(KEPT + envId);
  else if (envId !== NOBODY && acting.status.ready) localStorage.setItem(KEPT + envId, JSON.stringify(acting.status));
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
  await later(1300);
  if (mine !== acting.turn) return;
  const [next = null] = acting.needs;
  if (next) return void say(envId, { busy: false, needs: next, account: ["https", "taken", "page"].includes(next.kind) ? account : null });
  say(envId, { busy: false, ready: true, needs: null, address, account });
  if (envId !== NOBODY) return;
  // Someone reads the code.
  await later(5000);
  if (mine === acting.turn) usePhone.setState({ into: [IPHONE] });
}

/** What was asked of the person was done, wherever it is done. */
function given(envId: string) {
  const { seen, acts } = useLooks.getState();
  if (envId === NOBODY && seen?.tailnet && seen.tailnet.state !== "running") {
    say(envId, { busy: true });
    return acts?.join();
  }
  actingOf(envId).needs.shift();
  say(envId, { busy: true });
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
  else if (method === "phone_off") {
    actingOf(id).turn++;
    say(id, OFF);
    if (id === NOBODY) usePhone.setState({ into: [] });
  } else if (method !== "phone_status") given(id);
  return actingOf(id).status;
};

const HTTPS: PhoneNeed = { kind: "https", url: "https://login.tailscale.com/admin/dns" };
/** What it runs into once it is turned on, in the looks where something is missing. */
const NEEDS: Partial<Record<Look, PhoneNeed[]>> = { https: [HTTPS], permission: [{ kind: "permission", user: "ana", ask: "dialog", command: "sudo tailscale set --operator=ana" }], missing: [{ kind: "install" }], signedOut: [{ kind: "signIn", url: null }] };

const IPHONE: Phone = { id: "phone:iphone", name: "anas-iphone", kind: "ios", on: true };
const PIXEL: Phone = { id: "phone:pixel", name: "pixel-9", kind: "android", on: false };

/** How it is in one of the looks. */
export function showPhone(look: Look) {
  if (look === "real") return void readIn();
  usePhone.setState({ into: look === "phones" ? [IPHONE, PIXEL] : [] });
  const acting = actingOf(NOBODY);
  acting.turn++;
  acting.needs = [...(NEEDS[look] ?? [])];
  if (look === "signedOut") return void say(NOBODY, { ...OFF, on: true, needs: acting.needs[0]! });
  say(NOBODY, look === "ready" || look === "phones" ? { ...OFF, ...SAMPLE, on: true, ready: true } : OFF);
}

/** Another machine serves it: its new address, if it is on. Only in a look, for that address is of nobody. */
export function movePhone(name: string): string | null {
  if (useLooks.getState().look === "real" || !actingOf(NOBODY).status.ready) return null;
  return say(NOBODY, { address: `https://${name}.tail1a2b.ts.net` }).address;
}

/** A page of Tailscale was to be opened: here it is as if one had come back from it. */
function opened(envId: string): boolean {
  if (envId !== NOBODY && knows(envId, "phone_status")) return false;
  setTimeout(() => given(envId), 900);
  return true;
}

/** Those that are in the person's Tailscale, as if each had opened it; on a phone, that one. */
async function readIn() {
  const net = ON_PHONE ? null : await remotesHost()?.tailnet().catch(() => null);
  if (useLooks.getState().look === "real") usePhone.setState({ into: ON_PHONE ? [thisPhone(navigator.userAgent)] : phonesIn(net?.devices ?? []) });
}
function lookIn(): () => void {
  const look = () => void (document.visibilityState === "visible" && useLooks.getState().look === "real" && readIn());
  look();
  const timer = setInterval(look, 10_000);
  return () => clearInterval(timer);
}
export const isOn = () => actingOf(NOBODY).status.on;
usePhone.setState({ opened, lookIn });
