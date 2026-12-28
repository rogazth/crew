import { create } from "zustand";
import { client } from "../lib/client";
import { expectDrop, linkOf, LOCAL, reconnect, refreshRemotes } from "../lib/client/registry";
import { remotesHost } from "../lib/host";
import type { DropCause } from "../lib/client/drops";
import type { RemoteEnv } from "../lib/protocol";
import type { RemoteUpdateState } from "../lib/remotes";
import { attemptsIn } from "./attempts";
import { stopSharing } from "./machineShare";
import { actsOn } from "./looks";

/** What stops a machine's Crew for a moment. */
export type Work = "update" | "restart";

type Works = {
  /** What is being done to each now. */
  doing: Readonly<Record<string, Work>>;
  /** Of what is copied to it, from 0 to 1. */
  part: Readonly<Record<string, number>>;
  /** Those that main waits on, or updates by itself. */
  pending: Readonly<Record<string, RemoteUpdateState>>;
  problems: Record<string, string>;
};
export const useMachineWork = create<Works>()(() => ({ doing: {}, part: {}, pending: {}, problems: {} }));
const { attempt } = attemptsIn({ setState: (change) => useMachineWork.setState((state) => change(state)) });

const without = <Value>(all: Readonly<Record<string, Value>>, key: string) => Object.fromEntries(Object.entries(all).filter(([other]) => other !== key));

/** Hears how updates go, whoever began them, for as long as machines are looked at. The answer ends it. */
export function watchMachineWork(): () => void {
  const host = remotesHost();
  if (!host) return () => {};
  const take = (pending: Record<string, RemoteUpdateState>) => useMachineWork.setState({ pending });
  void host.updateStates().then(take, () => {});
  const stops = [
    host.onUpdateStates(take),
    host.onProgress(({ job, id, received, total }) => {
      if (id === "upload" && received !== undefined && total) useMachineWork.setState(({ part }) => ({ part: { ...part, [job]: received / total } }));
    }),
    host.onAutoUpdated(({ id, ok, message }) => {
      useMachineWork.setState(({ problems, part }) => ({ part: without(part, id), problems: ok ? without(problems, id) : { ...problems, [id]: message ?? "Could not be updated" } }));
      if (ok) reconnect(id);
    }),
  ];
  return () => stops.forEach((stop) => stop());
}

/** Its chats at work, which this would cut short. */
export const workingOn = async (envId: string): Promise<number> => (await remotesHost()?.busySessions(envId).catch(() => 0)) ?? 0;

/** While it is done, that the machine goes is no news. */
async function quietly<Value>(envId: string, cause: DropCause, act: () => Promise<Value>): Promise<Value> {
  const release = expectDrop(envId, cause);
  try {
    return await act();
  } finally {
    release();
  }
}

export async function doToMachine(envId: string, work: Work) {
  const acts = actsOn(envId);
  if (acts) return void (await acts.machine(envId, work));
  const host = remotesHost();
  if (!host || envId in useMachineWork.getState().doing) return;
  useMachineWork.setState(({ doing }) => ({ doing: { ...doing, [envId]: work } }));
  await attempt(envId, () =>
    quietly(envId, work, async () => {
      if (work === "restart") await host.restart(envId);
      else {
        await host.update(envId);
        await refreshRemotes();
      }
      reconnect(envId);
    }),
  );
  useMachineWork.setState(({ doing, part }) => ({ doing: without(doing, envId), part: without(part, envId) }));
}

/** Once none of its chats is at work. */
export const updateWhenIdle = (envId: string) => attempt(envId, async () => remotesHost()?.queueUpdate(envId));
export const stopWaiting = (envId: string) => attempt(envId, async () => remotesHost()?.cancelUpdate(envId));

/** What it is called, and how ssh reaches it. */
export async function saveMachine(envId: string, { name, ssh, user }: { name: string; ssh: string; user: string }) {
  const acts = actsOn(envId);
  if (acts) return void (await acts.machine(envId, { name }));
  const link = linkOf(envId);
  if (!link?.host || link.port === null) throw new Error("Its address is not known, so it can’t be changed. Remove it and add it again.");
  // Its own address is kept as none: it is what ssh is given then.
  await client.request<RemoteEnv>("remote_upsert", { id: envId, name, host: link.host, port: link.port, user, ssh: ssh === link.host ? "" : ssh }, LOCAL);
  await refreshRemotes();
}

/** Takes it out of Crew, and stops Crew on it. What it has stays there. What was left undone, if it could not be reached. */
export async function removeMachine(envId: string): Promise<boolean> {
  const acts = actsOn(envId);
  if (acts) return acts.machine(envId, "remove");
  return attempt(envId, () =>
    quietly(envId, "remove", async () => {
      await stopSharing(envId).catch(() => {});
      await remotesHost()!.remove(envId, false);
      await refreshRemotes();
    }),
  );
}
