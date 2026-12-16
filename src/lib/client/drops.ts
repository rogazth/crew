/**
 * How long a machine that was up may stay unreachable before the user hears it
 * dropped. A socket that hangs is only noticed after the 15 s ping timeout, and
 * once the network is back the link can take another 10 s backoff plus an 8 s
 * attempt to see it: a 20 s blip on a shaky network reads here as up to 40 s.
 * A daemon systemd restarts is back in seconds; the daemon itself gives a
 * silent window up at 60 s (PEER_TIMEOUT).
 */
export const DROP_GRACE_MS = 45_000;

/** A job the user asked for that takes the machine's crewd down on purpose. */
export type DropCause = "restart" | "update" | "remove";

/** `cause`: what the user last asked of it, when it did not come back after that. */
export type DropNews = { envId: string; kind: "lost" | "back"; cause: DropCause | null };

/**
 * Decides when a machine's drop is news. A drop is said once it lasts
 * `grace`, and its return only after a drop was said; a drop the user caused
 * (a restart, an update) is quiet while it runs and gets the grace after.
 */
export class DropWatch {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Down after being up, whether said or not yet. */
  private readonly down = new Set<string>();
  /** Said dropped, so their return is said too. */
  private readonly told = new Set<string>();
  /** Jobs running on each machine that take it down on purpose. */
  private readonly held = new Map<string, number>();
  /** The last such job, until the machine is back. */
  private readonly causes = new Map<string, DropCause>();

  constructor(
    private readonly say: (news: DropNews) => void,
    private readonly grace = DROP_GRACE_MS,
  ) {}

  /** The link's status changed. `ever`: it was up since the window opened; one that never was is not news. */
  status(envId: string, online: boolean, ever: boolean): void {
    if (online) {
      this.down.delete(envId);
      this.causes.delete(envId);
      this.disarm(envId);
      if (this.told.delete(envId)) this.say({ envId, kind: "back", cause: null });
      return;
    }
    if (!ever) return;
    this.down.add(envId);
    this.arm(envId);
  }

  /** A job the user asked for takes the machine down: quiet until the returned release, then the usual grace. */
  expect(envId: string, cause: DropCause): () => void {
    this.held.set(envId, (this.held.get(envId) ?? 0) + 1);
    this.causes.set(envId, cause);
    this.disarm(envId);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (this.held.get(envId) ?? 1) - 1;
      if (left > 0) this.held.set(envId, left);
      else this.held.delete(envId);
      if (this.down.has(envId)) this.arm(envId);
    };
  }

  /** After the Mac sleeps every link redials: each pending drop waits a full grace again. */
  rewind(): void {
    for (const envId of [...this.timers.keys()]) {
      this.disarm(envId);
      this.arm(envId);
    }
  }

  /** The machine left Crew: nothing pending about it is said. */
  forget(envId: string): void {
    this.disarm(envId);
    this.down.delete(envId);
    this.told.delete(envId);
    this.held.delete(envId);
    this.causes.delete(envId);
  }

  private arm(envId: string) {
    if (this.timers.has(envId) || this.told.has(envId) || this.held.has(envId)) return;
    const timer = setTimeout(() => {
      this.timers.delete(envId);
      this.told.add(envId);
      this.say({ envId, kind: "lost", cause: this.causes.get(envId) ?? null });
    }, this.grace);
    this.timers.set(envId, timer);
  }

  private disarm(envId: string) {
    const timer = this.timers.get(envId);
    if (timer !== undefined) clearTimeout(timer);
    this.timers.delete(envId);
  }
}

/** What the toast says about a drop. */
export function dropText(news: DropNews): string {
  if (news.kind === "back") return "Back online";
  if (news.cause === "restart") return "Didn't come back after the restart. Crew keeps trying.";
  if (news.cause === "update") return "Didn't come back after the update. Crew keeps trying.";
  return "Lost the connection. Crew keeps trying.";
}
