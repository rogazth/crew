import { create } from "zustand";
import { client } from "../lib/client";
import { envsOf, subscribeLinks } from "../lib/client/registry";
import type { LibraryChanged, WorkspaceLibrary } from "../lib/libraryContract";
import type { SessionStatusEvent } from "../lib/protocol";
import { machineAnswers } from "./machineAnswers";
import { useSessions } from "./sessions";
import type { Entry } from "./workspaceLibrary";

/** The last files the agents of a workspace made, over its machines. It is no part of what the Library shows, which may be narrowed to something else. */
export const useMadeFiles = create<Record<string, readonly Entry[]>>()(() => ({}));

/** Some of the last ones may be the person's own. */
const PAGE = 40;
const MOST = 8;
/** Older than this they are no news, and the Library has them. */
const NEWS_MS = 14 * 86_400_000;
const SETTLE_MS = 500;

async function read(workspaceId: string) {
  const answers = await Promise.all(
    envsOf(workspaceId)
      .filter((envId) => machineAnswers(envId) === "yes")
      .map((envId) =>
        client.request<WorkspaceLibrary>("library_workspace", { workspaceId, limit: PAGE }, envId).then(
          ({ files }) => files.map((file): Entry => ({ ...file, envId, key: `${envId} ${file.id}` })),
          () => null,
        ),
      ),
  );
  const held = useMadeFiles.getState()[workspaceId];
  // None could say: what was known stays.
  if (held && answers.every((answer) => answer === null)) return;
  const since = Date.now() - NEWS_MS;
  const files = answers.flatMap((answer) => answer ?? []).filter(({ given, missing, sentAt }) => !given && !missing && sentAt > since);
  const now = files.toSorted((a, b) => b.sentAt - a.sentAt).slice(0, MOST);
  if (JSON.stringify(held) !== JSON.stringify(now)) useMadeFiles.setState({ [workspaceId]: now });
}

/** Keeps them current while they are on screen. The answer ends it. */
export function watchMadeFiles(workspaceId: string): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      void read(workspaceId);
    }, SETTLE_MS);
  };
  const reached = () => envsOf(workspaceId).filter((envId) => machineAnswers(envId) === "yes").join();
  let from = reached();
  void read(workspaceId);
  const stops = [
    subscribeLinks(() => {
      const now = reached();
      if (now !== from) void read(workspaceId);
      from = now;
    }),
    client.on("library-changed", (payload) => (payload as LibraryChanged).workspaceId === workspaceId && soon()),
    client.on("session-status", (payload) => {
      const { sessionId, status } = payload as SessionStatusEvent;
      if (status === "done" && useSessions.getState().rows[sessionId]?.workspaceId === workspaceId) soon();
    }),
  ];
  return () => {
    clearTimeout(timer);
    for (const stop of stops) stop();
  };
}
