import type { AttachedFile } from "./blocks";

/**
 * A first message written before its session existed, as home's composer
 * does: the chat sends it as the session's first turn. It is gone after, so a
 * reopened tab resumes the conversation instead of asking again. What the
 * user typed is kept apart, as a draft on its way (`drafts.ts`), until the
 * daemon has taken that turn.
 */
type FirstPrompt = { text: string; files: AttachedFile[] };

const prompts = new Map<string, FirstPrompt>();

/** A message of files alone is one too. */
export function setFirstPrompt(sessionId: string, text: string, files: AttachedFile[] = []): void {
  if (text || files.length > 0) prompts.set(sessionId, { text, files });
}

/** The first message of this session, once. */
export function takeFirstPrompt(sessionId: string): FirstPrompt | undefined {
  const first = prompts.get(sessionId);
  prompts.delete(sessionId);
  return first;
}
