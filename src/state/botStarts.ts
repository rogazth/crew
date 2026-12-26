import { openChatDraft } from "./composer";
import { attachFiles } from "./draftFiles";
import { draftOf, isBlank, putBack, useDrafts } from "./drafts";
import { talkTo } from "./profiles";

/** Puts files with what is about to be said to a bot, for the person to say it. */
export async function giveFiles(workspaceId: string, sessionId: string, files: readonly File[]) {
  if (files.length === 0) return;
  talkTo(workspaceId, sessionId);
  await openChatDraft(sessionId);
  attachFiles(sessionId, files);
}

/** Goes to its chat with a few words begun, unless something is written there. */
export async function beginSaying(workspaceId: string, sessionId: string, text: string) {
  talkTo(workspaceId, sessionId);
  await openChatDraft(sessionId);
  if (isBlank(draftOf(useDrafts.getState(), sessionId))) putBack(sessionId, { text, files: [], named: [] });
}
