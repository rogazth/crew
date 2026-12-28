import { useEffect, useState } from "react";
import { remotesHost } from "../lib/host";
import type { TailscaleDevice } from "../lib/remotes";
import { useLooks } from "./looks";

/** A phone in the person's Tailscale. */
export type FoundPhone = { name: string; kind: "ios" | "android" };

const EVERY_MS = 4000;
const aWhile = () => new Promise<void>((next) => void setTimeout(next, EVERY_MS));

const phoneIn = (devices: readonly TailscaleDevice[]): FoundPhone | null => {
  const one = devices.find(({ os }) => /^(ios|android)$/i.test(os));
  return one ? { name: one.host, kind: /^ios$/i.test(one.os) ? "ios" : "android" } : null;
};

/** Looks until there is one, and says each time what it found. Returns what stops it. */
function lookFor(say: (one: FoundPhone | null) => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  let left = false;
  const look = async () => {
    const { seen } = useLooks.getState();
    // Looked at another way it is not there at once: that it comes is what is seen.
    if (seen) await aWhile();
    const net = seen ? seen.tailnet : await remotesHost()?.tailnet().catch(() => null);
    if (left) return;
    const one = phoneIn(net?.devices ?? []);
    say(one);
    if (!one && (seen || remotesHost())) timer = setTimeout(look, EVERY_MS);
  };
  void look();
  return () => {
    left = true;
    clearTimeout(timer);
  };
}

/** The first phone that is in the person's Tailscale, looked for while it is wanted. Null where none is, or this window can't look. */
export function useFoundPhone(wanted: boolean): FoundPhone | null {
  const [found, setFound] = useState<FoundPhone | null>(null);
  useEffect(() => (wanted ? lookFor(setFound) : undefined), [wanted]);
  return wanted ? found : null;
}
