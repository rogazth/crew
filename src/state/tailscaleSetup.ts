import { create } from "zustand";
import { client } from "../lib/client";
import { knows, LOCAL } from "../lib/client/registry";
import { failureText } from "../lib/failure";
import { openUrl } from "../lib/host";
import type { TailscaleStatus } from "../lib/protocol";
import { NOBODY, useLooks } from "./looks";

/** Where Tailscale is got, for any computer. */
export const DOWNLOAD = "https://tailscale.com/download";
/** How one signs in on a computer, as Tailscale tells it. */
const SIGN_IN = "https://tailscale.com/docs/how-to/quickstart";

type Setup = {
  /** How it goes on this computer, and in the looks, once it was said. */
  of: Readonly<Record<string, TailscaleStatus>>;
  /** It was told to do something, and has yet to answer. */
  asked: boolean;
  /** Answers whether it took care of a page that was to be opened. Null in a release. */
  opened: ((envId: string) => boolean) | null;
};
/** Tailscale put on this computer, and signed in to, by its own crewd. */
export const useSetup = create<Setup>()(() => ({ of: {}, asked: false, opened: null }));

const doorOf = (look: string) => (look === "real" ? LOCAL : NOBODY);
const door = () => doorOf(useLooks.getState().look);

export function useTailscaleSetup(): { step: TailscaleStatus["step"]; problem: string | null; asked: boolean } {
  const at = useLooks((state) => doorOf(state.look));
  const said = useSetup((state) => state.of[at]);
  const asked = useSetup((state) => state.asked);
  return { step: said?.step ?? null, problem: said?.problem ?? null, asked };
}

/** The person pressed for it in this window, and the page to sign in has yet to open: it opens by itself once, however far installing it was from there. */
let wanted = false;
/** How many times each has told it by itself: what was asked before that is old by then. */
let told = 0;

export function put(envId: string, status: TailscaleStatus) {
  const was = useSetup.getState().of[envId];
  useSetup.setState(({ of }) => ({ of: { ...of, [envId]: status } }));
  // It ended without one.
  if (was?.step && !status.step) wanted = false;
  if (!wanted || status.step?.kind !== "signIn") return;
  wanted = false;
  if (!useSetup.getState().opened?.(envId)) void openUrl(status.step.url);
}

client.on("tailscale", (payload, envId) => {
  if (envId !== LOCAL) return;
  told += 1;
  put(envId, payload as TailscaleStatus);
});

type Asked = "tailscale_status" | "tailscale_install" | "tailscale_connect" | "tailscale_allow" | "tailscale_cancel";

async function ask(method: Asked, envId: string) {
  const before = told;
  const status = await client.request<TailscaleStatus>(method, {}, envId);
  if (told === before) put(envId, status);
}

/** What the person asks of it. What stops it is said where it is seen. */
async function does(method: Asked, envId: string) {
  useSetup.setState({ asked: true });
  try {
    await ask(method, envId);
  } catch (failure) {
    wanted = false;
    put(envId, { state: useSetup.getState().of[envId]?.state ?? "quiet", step: null, problem: failureText(failure) });
  } finally {
    useSetup.setState({ asked: false });
  }
}

/** Installs it as far as this computer lets that be done from here, and goes on to sign in. A crewd that can't has its page opened, where it is got. */
export function installTailscale() {
  const at = door();
  if (!knows(at, "tailscale_install")) return openUrl(DOWNLOAD);
  wanted = true;
  return does("tailscale_install", at);
}

/** Opens the page to sign in to it, as many times as it is pressed. */
export function signInToTailscale() {
  const at = door();
  if (!knows(at, "tailscale_connect")) return openUrl(SIGN_IN);
  wanted = true;
  return does("tailscale_connect", at);
}

/** Lets this user change Tailscale, which signing in takes. */
export function allowTailscale() {
  wanted = true;
  return does("tailscale_allow", door());
}

export function cancelTailscale() {
  wanted = false;
  return does("tailscale_cancel", door());
}

/** Reads how it goes, for one that began before this was on screen. From then on it is told. */
export function readTailscaleSetup() {
  if (knows(LOCAL, "tailscale_status")) ask("tailscale_status", LOCAL).catch(() => {});
}
