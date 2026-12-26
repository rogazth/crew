import { client } from "../lib/client";
import { onConnected, subscribeLinks } from "../lib/client/registry";
import type { ProcessRemoved, ProcessRun } from "../lib/protocol";
import { isOn, serviceSaid, standingOf, type Place, type Service, type Standing } from "../lib/services";
import { folderName } from "../lib/newSession";
import { settle, tell } from "./notices";
import { serviceWord } from "./onScreen";
import { lookAtServices, useServices } from "./services";
import { useWorkspaces } from "./workspaces";

/** How a run was, and which run it was. */
type Was = { standing: Standing; startedAt: number | null };

/** An older crewd leaves out what is null. */
const whole = (run: ProcessRun): ProcessRun => ({ ...run, worktree: run.worktree ?? null, exitCode: run.exitCode ?? null, startedAt: run.startedAt ?? null });

/** The runs that ended badly since the service was last heard of: one that falls as soon as it is up may never be seen up, but is another run. */
export function fallen(before: ReadonlyMap<Place, Was>, runs: readonly ProcessRun[]): ProcessRun[] {
  return runs.filter((run) => {
    const was = before.get(run.worktree);
    return standingOf(run) === "failed" && !(was?.standing === "failed" && was.startedAt === run.startedAt);
  });
}

/** What a service does from one time it is heard of to the next is news. */
function tellOf(was: Service, { id, name, workspaceId, runs: said }: Service) {
  const before = new Map(was.runs.map(whole).map((run) => [run.worktree, { standing: standingOf(run), startedAt: run.startedAt }]));
  const runs = said.map(whole);
  // The one that fell is up again, or on its way.
  if (runs.some((run) => isOn(standingOf(run)) && before.get(run.worktree)?.standing === "failed")) settle(serviceWord(id));
  for (const run of fallen(before, runs)) {
    const place = run.worktree;
    const { text } = serviceSaid([{ place, standing: "failed", run }], (at) => folderName(at ?? ""));
    void tell({ kind: "process", about: serviceWord(id), same: `${serviceWord(id)} ${place ?? ""}`, title: name, text, lead: "service", target: { workspaceId, serviceId: id } });
  }
}

/** The one list of services (services.ts) of every workspace, read once and then kept by what each machine says. */
const lookAtAll = () => useWorkspaces.getState().list.forEach(({ id }) => lookAtServices(id));

export function followServices() {
  // One that is here the first time is no news. Those not on screen are in the list too.
  useServices.subscribe(({ rows }, { rows: were }) => {
    if (rows === were) return;
    for (const [id, service] of Object.entries(rows)) if (were[id] && were[id] !== service) tellOf(were[id], service);
  });
  client.on("process-removed", (payload) => settle(serviceWord((payload as ProcessRemoved).id)));
  // What fell while its machine could not be heard is told when it is back, and only that. After the list has said what it missed.
  onConnected(() => queueMicrotask(lookAtAll));
  subscribeLinks(lookAtAll);
  useWorkspaces.subscribe(({ list }, before) => list !== before.list && lookAtAll());
  lookAtAll();
}
