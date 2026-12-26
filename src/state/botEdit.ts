import { client } from "../lib/client";
import { envOfSession } from "../lib/client/registry";
import type { SessionUpdate } from "../lib/protocol";
import type { Session } from "../lib/types";
import { changeSession, dropSession, useSessions } from "./sessions";

/** What it is called and what it does, at once: it goes back if its machine refuses. */
export async function changeBot(id: string, change: Partial<Pick<Session, "name" | "description">>) {
  const row = useSessions.getState().rows[id];
  if (!row) return;
  const { name, provider, model, description, notifications, autonomy } = row;
  changeSession(id, (held) => ({ ...held, ...change }));
  try {
    await client.request("session_update", { id, name, provider, model, description, notifications, autonomy, ...change } satisfies SessionUpdate, envOfSession(id));
  } catch (failure) {
    changeSession(id, (held) => ({ ...held, name, description }));
    throw failure;
  }
}

export async function deleteBot(id: string) {
  await client.request("session_delete", { id }, envOfSession(id));
  dropSession(id);
}
