import { create } from "zustand";
import { client } from "../lib/client";
import { subscribeLinks } from "../lib/client/registry";
import { failureText } from "../lib/failure";
import { openUrl } from "../lib/host";
import type { PhoneStatus } from "../lib/protocol";
import { NOBODY, useLooks } from "./looks";
import { machineAnswers } from "./machineAnswers";
import { useKeeper } from "./machineList";

type Phone = {
  /** How each machine is on letting the person's phones in, once it has said. */
  of: Readonly<Record<string, PhoneStatus>>;
  /** Answers whether it took care of a page that was to be opened. Null in a release. */
  opened: ((envId: string) => boolean) | null;
};
export const usePhone = create<Phone>()(() => ({ of: {}, opened: null }));

/** Who lets phones in: the machine that keeps everything, or nobody while they are looked at another way. Null while it is not known. */
export function usePhoneDoor(): string | null {
  const looked = useLooks((state) => state.look !== "real");
  const keeper = useKeeper();
  return looked ? NOBODY : keeper;
}
/** How that one is on it. */
export function usePhoneStatus(): PhoneStatus | undefined {
  const door = usePhoneDoor();
  return usePhone((state) => state.of[door ?? ""]);
}

/** How many times each has told it by itself: what was asked before that is old by then. */
const told = new Map<string, number>();
const put = (envId: string, status: PhoneStatus) => usePhone.setState(({ of }) => ({ of: { ...of, [envId]: status } }));

client.on("phone", (payload, envId) => {
  told.set(envId, (told.get(envId) ?? 0) + 1);
  put(envId, payload as PhoneStatus);
});

type Asked = "phone_status" | "phone_on" | "phone_connect" | "phone_allow";

async function ask(method: Asked, envId: string): Promise<PhoneStatus> {
  const before = told.get(envId);
  const status = await client.request<PhoneStatus>(method, {}, envId);
  if (told.get(envId) === before) put(envId, status);
  return usePhone.getState().of[envId] ?? status;
}

/** What the person asks of it. What stops it is said where it is seen. */
async function does(method: Asked, envId: string): Promise<PhoneStatus | null> {
  try {
    return await ask(method, envId);
  } catch (failure) {
    const was = usePhone.getState().of[envId];
    if (was) put(envId, { ...was, busy: false, problem: failureText(failure) });
    return null;
  }
}

/** What a press of «Show code» may still open by itself, once each: Tailscale's page for HTTPS, and the system's question to let them change it. */
type Itself = "https" | "permission";
const itself = new Set<Itself>();
export const codeAsked = () => void itself.add("https").add("permission");
export const opensItself = (what: Itself) => itself.has(what);
/** Answers whether it is to be opened now: that was the only time for this press. */
export const forThisPress = (what: Itself) => itself.delete(what);

export const turnPhoneOn = (envId: string) => does("phone_on", envId);
export const allowPhone = (envId: string) => does("phone_allow", envId);

/** Connects Tailscale there. Where that takes a sign in, its page opens. */
export async function connectPhone(envId: string) {
  const status = await does("phone_connect", envId);
  if (status?.needs?.kind === "signIn" && status.needs.url) openForPhone(envId, status.needs.url);
}

/** Opens a page where something is done that it waits for: crewd looks again and again, and goes on by itself. */
export function openForPhone(envId: string, url: string) {
  if (!usePhone.getState().opened?.(envId)) void openUrl(url);
}

/** Keeps it current while it is on screen: it can also change outside, and one comes back from there. The answer ends it. */
export function watchPhone(envId: string): () => void {
  // One that is away keeps what it last said.
  const read = () => void (machineAnswers(envId) === "yes" && ask("phone_status", envId).catch(() => {}));
  let answered = false;
  const linked = () => {
    const answers = machineAnswers(envId) === "yes";
    if (answers && !answered) read();
    answered = answers;
  };
  linked();
  const unlink = subscribeLinks(linked);
  window.addEventListener("focus", read);
  return () => {
    unlink();
    window.removeEventListener("focus", read);
  };
}
