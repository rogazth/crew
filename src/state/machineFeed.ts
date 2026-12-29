import { client } from "../lib/client";
import { getLinks, linkOf, onConnected, subscribeLinks } from "../lib/client/registry";
import { machineAnswers } from "./machineAnswers";

/** What a machine says whole each time it changes. Its number goes up: an event can come before the answer to a question asked earlier. */
type Said = { seq: number };

/** They are all of agents in the browser: no machine is asked or heard of them while agents may not use it. */
const feeds = new Set<() => void>();
let runs = true;
export function runFeeds(run: boolean) {
  if (run === runs) return;
  runs = run;
  for (const settle of feeds) settle();
}

/**
 * One thing every machine has a list of, kept as each last said it: asked for when the machine is reached, heard as it changes, and nothing once
 * the machine is out of reach. A machine that is older does not have it.
 */
export function machineFeed<T extends Said>(event: string, method: string, changed: (byMachine: ReadonlyMap<string, T>) => void) {
  const held = new Map<string, T>();
  const take = (envId: string, said: T) => {
    if (!runs || said.seq < (held.get(envId)?.seq ?? -Infinity)) return;
    held.set(envId, said);
    changed(held);
  };
  const ask = (envId: string) => {
    if (!runs) return;
    // One that was away may count from the start.
    held.delete(envId);
    void client.request<T>(method, {}, envId).then(
      (said) => take(envId, said),
      () => {},
    );
  };
  client.on(event, (payload, envId) => take(envId, payload as T));
  onConnected(ask);
  subscribeLinks(() => {
    const gone = [...held.keys()].filter((envId) => linkOf(envId)?.status !== "online");
    for (const envId of gone) held.delete(envId);
    if (gone.length > 0) changed(held);
  });
  const start = () => {
    for (const { id } of getLinks()) if (machineAnswers(id) === "yes") ask(id);
  };
  feeds.add(() => {
    if (runs) return start();
    held.clear();
    changed(held);
  });
  start();
}
