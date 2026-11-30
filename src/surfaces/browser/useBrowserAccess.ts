import { useEffect, useSyncExternalStore } from "react";
import type { Option } from "../../chrome/kit";
import * as api from "../../lib/api";
import { access, hostOf, userAccessSetting, type AccessRequest, type UserAccess } from "../../lib/browser/access";
import { saveSetting, useSetting } from "../../lib/settingsEngine/store";
import { client } from "../../lib/client";
import { getLinks, LOCAL, subscribeLinks } from "../../lib/client/registry";
import { dispatchNotification } from "../../lib/notifications";
import type { BrowserAccess } from "../../lib/protocol";

let watching = false;
/** Requests already told about, so each makes one banner. */
const announced = new Set<string>();

/**
 * A request is news as an approval is, under the same switch: a banner or a
 * toast unless its session is the one on screen, where its card is. One
 * with the asking session's parent, which has full autonomy, is the parent's
 * to answer, and is not announced.
 */
function announce(all: readonly AccessRequest[]): void {
  const requests = all.filter(isTheirs);
  const live = new Set(requests.map((request) => `${request.env}\n${request.id}`));
  for (const key of announced) if (!live.has(key)) announced.delete(key);
  for (const request of requests) {
    const key = `${request.env}\n${request.id}`;
    if (announced.has(key)) continue;
    announced.add(key);
    void dispatchNotification({
      source: "approval",
      title: `${request.sessionName} wants to use your browser`,
      body: request.tab ? `${request.title || hostOf(request.url)}, ${hostOf(request.url)}` : `To open ${hostOf(request.url)}`,
      session: { id: request.sessionId, workspaceId: request.workspaceId, notifications: true },
      key: `browser-access:${key}`,
    });
  }
}

/** Started by the first reader and kept for the life of the window, like the leases. */
function watch() {
  if (watching) return;
  watching = true;
  const loadFrom = (env: string) =>
    void api
      .browserAccessList(env)
      .then((all) => access.set(all, env))
      .catch(() => {});
  client.on("browser-access", (payload, env) => access.set(payload as BrowserAccess, env ?? LOCAL));
  access.subscribe(() => announce(access.requests()));
  // A daemon that drops says nothing more about its requests: they go. One that comes back
  // (restarted, or reached again) may count from scratch, so its old number is forgotten first.
  const online = new Set(getLinks().filter((link) => link.status === "online").map((link) => link.id));
  subscribeLinks(() => {
    for (const link of getLinks()) {
      if (link.status === "online" && !online.has(link.id)) {
        online.add(link.id);
        access.forget(link.id);
        loadFrom(link.id);
      } else if (link.status !== "online" && online.delete(link.id)) {
        access.forget(link.id);
      }
    }
  });
  for (const env of new Set([LOCAL, ...online])) loadFrom(env);
}

/** Keeps the window's list of requests current, for the cards, the statuses and the news of each. */
export function useAccessWatch(): void {
  useEffect(() => watch(), []);
}

const subscribe = (cb: () => void) => {
  watch();
  return access.subscribe(cb);
};

/** A request on the person's screen: not, or no longer, with the asking session's parent. */
export function isTheirs(request: AccessRequest): boolean {
  return request.parentId === undefined;
}

/** Every request waiting, on the person or a parent, from any machine, oldest first. */
export function useAccessRequests(): readonly AccessRequest[] {
  return useSyncExternalStore(subscribe, access.requests);
}

/** The request `sessionId` waits on, if any: a session asks for one thing at a time. */
export function useAccessRequestOf(sessionId: string | undefined): AccessRequest | undefined {
  const requests = useAccessRequests();
  return sessionId ? requests.find((request) => request.sessionId === sessionId) : undefined;
}

/** Answers a request on the machine that asked. Gone already (another window, the turn ended): it just goes. */
export async function answerAccess(request: AccessRequest, allow: boolean): Promise<void> {
  access.drop(request.env, request.id);
  try {
    await api.browserAccessAnswer(request.id, allow, request.env);
  } catch (error) {
    // Answered elsewhere, or its turn ended: nothing to show. Anything else, the person answers again.
    if (!/no longer waiting/i.test(error instanceof Error ? error.message : String(error))) access.restore(request.env, request.id);
  }
}

/** The setting's words, the same in Settings and in a workspace's settings. */
export const ACCESS_LABEL = "Browser access";
export const ACCESS_DESCRIPTION = "Whether agents ask before using your tabs.";

/** What Ask first, Always allow and Never allow mean, in the words the settings use. */
export const ACCESS_CHOICES: Option<UserAccess>[] = [
  { value: "ask", label: "Ask first" },
  { value: "always", label: "Always allow" },
  { value: "never", label: "Never allow" },
];

/** Everywhere, unless a workspace says otherwise. */
export function useUserAccess(): [UserAccess, (mode: UserAccess) => void] {
  const mode = useSetting(userAccessSetting);
  return [mode, (next) => saveSetting(userAccessSetting, next)];
}
