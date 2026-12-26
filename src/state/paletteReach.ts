import { getLinks, LOCAL } from "../lib/client/registry";
import { useRoutines } from "./routines";
import { useServices } from "./services";
import { useSessions, watchSessions } from "./sessions";
import { onWorkspaceListed, useWorkspaces } from "./workspaces";

/** The machines that can be asked now. */
export const answering = (): string[] => getLinks().flatMap(({ id, status, mismatch }) => (id === LOCAL || (status === "online" && !mismatch) ? [id] : []));

let following = false;

/** Lists the chats of every workspace, also of those that come later, and follows them from then on: until then the window knows only those of the ones it showed. */
export function watchEveryChat() {
  for (const { id } of useWorkspaces.getState().list) watchSessions(id);
  if (!following) onWorkspaceListed(watchSessions);
  following = true;
}

/** Hears when there may be more to go to than there was: a workspace, a chat, a routine or a service. Also at once, for what came just before. The answer ends it. */
export function onMoreToFind(hear: () => void): () => void {
  const lists = <Lists>(now: { lists: Lists }, before: { lists: Lists }) => now.lists !== before.lists && hear();
  const offs = [useWorkspaces.subscribe((now, before) => now.list !== before.list && hear()), useSessions.subscribe(lists), useRoutines.subscribe(lists), useServices.subscribe(lists)];
  hear();
  return () => offs.forEach((off) => off());
}
