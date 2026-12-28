import { create } from "zustand";
import { remotesHost } from "../lib/host";
import type { Tailnet } from "../lib/remotes";
import { onFront } from "./front";
import { useLooks } from "./looks";

/** What this computer is without before it can be in the person's Tailscale. One that is only turned off lacks nothing: the way to turn it on is where it is needed. */
export type TailscaleLack = "missing" | "signedOut" | "nothing";

// One that doesn’t answer is there, and what is wrong with it is said where it is needed.
const lackOf = ({ state }: Pick<Tailnet, "state">): TailscaleLack => (state === "missing" || state === "signedOut" ? state : "nothing");

/** As it was last seen: a page that is come back to has it at once. Null until it was looked at. */
const useHere = create<{ lack: TailscaleLack | null }>()(() => ({ lack: null }));

const EVERY_MS = 3000;

/** Null while it is not known. A page of the browser can't look, and says nothing of it. */
export function useTailscaleLack(): TailscaleLack | null {
  const real = useHere((state) => state.lack);
  const seen = useLooks((state) => state.seen);
  if (seen) return seen.tailnet ? lackOf(seen.tailnet) : "nothing";
  return remotesHost() ? real : "nothing";
}

/** Looks now, and again and again while the window can be seen: it is put there, signed in to and signed out of outside. The answer ends it. */
export function watchTailscaleHere(): () => void {
  const host = remotesHost();
  if (!host) return () => {};
  let left = false;
  let timer: ReturnType<typeof setTimeout>;
  let asked = 0;
  const look = async () => {
    clearTimeout(timer);
    const mine = ++asked;
    const lack = await host.tailnet().then(lackOf, () => "nothing" as const);
    if (left || mine !== asked) return;
    useHere.setState({ lack });
    // Out of sight it rests, until `onFront` says it is back.
    if (document.visibilityState === "visible") timer = setTimeout(look, EVERY_MS);
  };
  void look();
  const rest = onFront(() => void look());
  return () => {
    left = true;
    clearTimeout(timer);
    rest();
  };
}
