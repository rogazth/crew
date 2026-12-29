import { client } from "../lib/client";
import { envOfSession } from "../lib/client/registry";

/** Stops what the chat is at. */
export const stopChat = (sessionId: string) => client.request("turn_stop", { sessionId }, envOfSession(sessionId));
