import { create } from "zustand";
import { client } from "../lib/client";
import { subscribeLinks } from "../lib/client/registry";
import { failureText } from "../lib/failure";
import { openUrl } from "../lib/host";
import type { PhoneStatus } from "../lib/protocol";
import { machineAnswers } from "./machineAnswers";

type Phone = {
  /** How each machine is on the person's phone, once it has said. */
  of: Readonly<Record<string, PhoneStatus>>;
  /** The machine it is being set up on, until the person says they are done. */
  setting: string | null;
  /** One more, where there was one: that the first is there says nothing of it. */
  another: boolean;
  /** Answers whether it took care of a page that was to be opened. Null in a release. */
  opened: ((envId: string) => boolean) | null;
};
export const usePhone = create<Phone>()(() => ({ of: {}, setting: null, another: false, opened: null }));

/** How many times each has told it by itself: what was asked before that is old by then. */
const told = new Map<string, number>();
const put = (envId: string, status: PhoneStatus) => usePhone.setState(({ of }) => ({ of: { ...of, [envId]: status } }));

client.on("phone", (payload, envId) => {
  told.set(envId, (told.get(envId) ?? 0) + 1);
  put(envId, payload as PhoneStatus);
});

type Asked = "phone_status" | "phone_on" | "phone_off" | "phone_connect" | "phone_allow";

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

export const turnPhone = (envId: string, on: boolean) => does(on ? "phone_on" : "phone_off", envId);
export const allowPhone = (envId: string) => void does("phone_allow", envId);

/** Connects Tailscale there. Where that takes a sign in, its page opens. */
export async function connectPhone(envId: string) {
  const status = await does("phone_connect", envId);
  if (status?.needs?.kind === "signIn" && status.needs.url) openForPhone(envId, status.needs.url);
}

/** Opens a page where something is done that it waits for: crewd looks again and again, and goes on by itself. */
export function openForPhone(envId: string, url: string) {
  if (!usePhone.getState().opened?.(envId)) void openUrl(url);
}

/** Begins, from nothing: it stays in its steps until the person is done. */
export function setUpPhone(envId: string) {
  usePhone.setState({ setting: envId, another: false });
  void turnPhone(envId, true);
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
