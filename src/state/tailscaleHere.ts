import { create } from "zustand";
import { remotesHost } from "../lib/host";
import { onFront } from "./front";
import { useLooks } from "./looks";

/** Whether this computer is without Tailscale, as it was last seen: a page that is come back to has it at once. Null until it was looked at. */
const useHere = create<{ without: boolean | null }>()(() => ({ without: null }));

const EVERY_MS = 3000;

/** Null while it is not known. A page of the browser can't look, and says nothing of it. */
export function useWithoutTailscale(): boolean | null {
  const real = useHere((state) => state.without);
  const seen = useLooks((state) => state.seen);
  if (seen) return seen.tailnet?.state === "missing";
  return remotesHost() ? real : false;
}

/** Looks now, and again and again while it is not there: it is put there outside. The answer ends it. */
export function watchTailscaleHere(): () => void {
  const host = remotesHost();
  if (!host) return () => {};
  let left = false;
  let timer: ReturnType<typeof setTimeout>;
  let asked = 0;
  const look = async () => {
    clearTimeout(timer);
    const mine = ++asked;
    // One that doesn’t answer is there, and what is wrong with it is said where it is needed.
    const without = await host.tailnet().then(
      ({ state }) => state === "missing",
      () => false,
    );
    if (left || mine !== asked) return;
    useHere.setState({ without });
    if (without) timer = setTimeout(look, EVERY_MS);
  };
  void look();
  const rest = onFront(() => void look());
  return () => {
    left = true;
    clearTimeout(timer);
    rest();
  };
}
