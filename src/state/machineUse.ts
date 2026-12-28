import { create } from "zustand";
import { client } from "../lib/client";
import { subscribeLinks } from "../lib/client/registry";
import { joinSamples, type MachineSample } from "../lib/machineUse";
import { PRETENDS } from "../lib/pretend";
import type { MachineInfo } from "../lib/protocol";
import { machineAnswers } from "./machineAnswers";

export type Disk = { used: number; total: number };

type Use = {
  samples: readonly MachineSample[];
  /** How many wait for its cores, and how many cores there are. */
  load: { now: number; cpus: number } | null;
};

type Uses = {
  /** By machine, once it has answered. Null: it can't say, for its Crew is from before. */
  of: Readonly<Record<string, Use | null>>;
  /** What a machine's disk has. Null where no machine says it. */
  diskOf: ((envId: string) => Disk) | null;
};

export const useMachineUse = create<Uses>()(() => ({ of: {}, diskOf: null }));

if (PRETENDS) void import("./machineUse.pretend").then(({ begin }) => begin(useMachineUse));

/** A machine reads itself every 30 seconds: no reading is on its way for longer than this. */
const EVERY_MS = 10_000;

const put = (envId: string, use: Use | null) => useMachineUse.setState(({ of }) => ({ of: { ...of, [envId]: use } }));

async function read(envId: string) {
  const held = useMachineUse.getState().of[envId]?.samples ?? [];
  const since = held.at(-1)?.at;
  try {
    const [more, info] = await Promise.all([
      client.request<MachineSample[]>("machine_metrics", since === undefined ? {} : { since }, envId),
      client.request<MachineInfo>("daemon_info", {}, envId),
    ]);
    put(envId, { samples: joinSamples(useMachineUse.getState().of[envId]?.samples ?? [], more), load: { now: info.load, cpus: info.cpus } });
  } catch {
    // What it said before stands: it may only be going.
    if (held.length === 0) put(envId, null);
  }
}

/** Keeps what a machine uses current while it is on screen, and asks nothing of one that is off or while nobody sees the window. The answer ends it. */
export function watchMachineUse(envId: string): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let [asking, left] = [false, false];
  const look = async () => {
    clearTimeout(timer);
    if (asking || left || document.hidden || machineAnswers(envId) !== "yes") return;
    asking = true;
    await read(envId);
    asking = false;
    if (!left) timer = setTimeout(look, EVERY_MS);
  };
  // One that comes back is asked at once.
  let answered = false;
  const linked = () => {
    const answers = machineAnswers(envId) === "yes";
    if (answers && !answered) void look();
    answered = answers;
  };
  linked();
  const unlink = subscribeLinks(linked);
  const seen = () => void look();
  document.addEventListener("visibilitychange", seen);
  return () => {
    left = true;
    clearTimeout(timer);
    unlink();
    document.removeEventListener("visibilitychange", seen);
  };
}
