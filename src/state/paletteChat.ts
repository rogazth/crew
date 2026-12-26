import { client } from "../lib/client";
import { envOfSession } from "../lib/client/registry";
import type { SessionUpdate } from "../lib/protocol";
import { useSessions } from "./sessions";

/** Every window hears of it from its machine. */
export async function renameChat(id: string, name: string) {
  const row = useSessions.getState().rows[id];
  if (!row) return;
  const { provider, model, description, notifications, autonomy } = row;
  const change: SessionUpdate = { id, name, provider, model, description, notifications, autonomy };
  await client.request("session_update", change, envOfSession(id));
}

/** Stops what the chat is at. */
export const stopChat = (sessionId: string) => client.request("turn_stop", { sessionId }, envOfSession(sessionId));
