import { create } from "zustand";
import { remotesHost } from "../lib/host";
import type { Tailnet } from "../lib/remotes";
import { onFront } from "./front";
import { useLooks } from "./looks";
import { readTailscaleSetup, useSetup } from "./tailscaleSetup";
import { LOCAL } from "../lib/client/registry";
import type { TailscaleStatus } from "../lib/protocol";

/** What this computer is without before it can be in the person's Tailscale. One that is only turned off lacks nothing: the way to turn it on is where it is needed. */
export type TailscaleLack = "missing" | "signedOut" | "nothing";

// One that doesn’t answer is there, and what is wrong with it is said where it is needed.
const lackOf = ({ state }: Pick<Tailnet | TailscaleStatus, "state">): TailscaleLack => (state === "missing" || state === "signedOut" ? state : "nothing");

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

/** While it is being installed it is there already, and says nothing yet: until that ends, it is not. */
const isGoingIn = (setup: TailscaleStatus | undefined) => !!setup?.step && (setup.state === "missing" || setup.state === "quiet");

/** Looks now, and again and again while the window can be seen: it is put there, signed in to and signed out of outside. The answer ends it. */
export function watchTailscaleHere(): () => void {
  const host = remotesHost();
  if (!host) return () => {};
  let left = false;
  let timer: ReturnType<typeof setTimeout>;
  let asked = 0;
  const setup = () => useSetup.getState().of[LOCAL];
  const look = async () => {
    clearTimeout(timer);
    const mine = ++asked;
    if (isGoingIn(setup())) return useHere.setState(({ lack }) => ({ lack: lack === "signedOut" ? lack : "missing" }));
    const lack = await host.tailnet().then(lackOf, () => "nothing" as const);
    if (left || mine !== asked) return;
    useHere.setState({ lack });
    // Out of sight it rests, until `onFront` says it is back.
    if (document.visibilityState === "visible") timer = setTimeout(look, EVERY_MS);
  };
  void look();
  readTailscaleSetup();
  const rest = onFront(() => void look());
  const unhear = useSetup.subscribe((now, before) => {
    const [is, was] = [now.of[LOCAL], before.of[LOCAL]];
    if (is === was || (isGoingIn(is) && isGoingIn(was))) return;
    // Just installed, what it lacks is known at once.
    if (is && isGoingIn(was)) useHere.setState({ lack: lackOf(is) });
    void look();
  });
  return () => {
    left = true;
    clearTimeout(timer);
    rest();
    unhear();
  };
}
