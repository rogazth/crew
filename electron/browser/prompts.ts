import { randomUUID } from "node:crypto";
import type { WebContents } from "electron";
import { CHANNELS, type PagePrompt, type PromptAnswer } from "../../src/lib/browser/bridge";

/**
 * Questions a page puts to the person: a permission, a site's sign-in,
 * another app. Each is shown over the page it came from and waits for the
 * window's answer; a page that navigates away or closes takes its questions
 * with it, answered with null.
 */

/** Distributes Omit over the union, so each kind keeps its own fields. */
type Ask<T> = T extends PagePrompt ? Omit<T, "id" | "webContentsId"> : never;
export type PromptRequest = Ask<PagePrompt>;

type Pending = PromptTarget & { resolve: (answer: PromptAnswer) => void; timer: ReturnType<typeof setTimeout> };

const pending = new Map<string, Pending>();
/** A page asks at most this many questions at once; past it, the rest are answered no. */
const MAX_PER_PAGE = 8;
/**
 * A question nobody answers is answered no after this, and taken off the
 * window: the page's request (a permission, a sign-in) waits on it, and so
 * would an agent driving the page.
 */
export const PROMPT_TTL_MS = 10 * 60_000;

/** Where a page's questions go: the window that embeds it, over the page with this webContents id. `from`: the popup of that page that asks. */
export type PromptTarget = { host: WebContents; pageId: number; from?: number };

export function ask(target: PromptTarget, request: PromptRequest): Promise<PromptAnswer> {
  const { host, pageId, from = pageId } = target;
  if (host.isDestroyed()) return Promise.resolve(null);
  let open = 0;
  for (const entry of pending.values()) if (entry.pageId === pageId) open++;
  if (open >= MAX_PER_PAGE) return Promise.resolve(null);
  const id = randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (!pending.delete(id)) return;
      resolve(null);
      if (!host.isDestroyed()) host.send(CHANNELS.promptGone, id);
    }, PROMPT_TTL_MS);
    pending.set(id, { host, pageId, from, resolve, timer });
    host.send(CHANNELS.prompt, { ...request, id, webContentsId: pageId } as PagePrompt);
  });
}

/** From the window that was asked, and no other: the id alone proves nothing. */
export function answer(sender: WebContents, id: unknown, value: unknown): void {
  if (typeof id !== "string") return;
  const entry = pending.get(id);
  if (!entry || entry.host !== sender) return;
  pending.delete(id);
  clearTimeout(entry.timer);
  entry.resolve(parseAnswer(value));
}

/** Whether a page waits on an answer: one that is stopped by its own question is not one that hangs. */
export function isAsking(pageId: number): boolean {
  return [...pending.values()].some((entry) => entry.pageId === pageId);
}

/** Every question a page or a popup left open, answered null and taken off the window. */
export function dropPrompts(contentsId: number): void {
  for (const [id, entry] of pending) {
    if (entry.pageId !== contentsId && entry.from !== contentsId) continue;
    pending.delete(id);
    clearTimeout(entry.timer);
    entry.resolve(null);
    if (!entry.host.isDestroyed()) entry.host.send(CHANNELS.promptGone, id);
  }
}

/** A window that closes, reloads or crashes answers nothing more: what showed the questions is gone. */
export function dropHost(host: WebContents): void {
  for (const [id, entry] of pending) {
    if (entry.host !== host) continue;
    pending.delete(id);
    clearTimeout(entry.timer);
    entry.resolve(null);
  }
}

const FIELD = 1024;

/** The answer arrives from the renderer, so only the shapes a prompt can take get through. */
export function parseAnswer(value: unknown): PromptAnswer {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.allow === "boolean") return { allow: v.allow, remember: v.remember === true };
  if (typeof v.username === "string" && typeof v.password === "string") {
    if (v.username.length > FIELD || v.password.length > FIELD) return null;
    return { username: v.username, password: v.password };
  }
  if (typeof v.open === "boolean") return { open: v.open };
  if (typeof v.settings === "boolean") return { settings: v.settings };
  if (typeof v.leave === "boolean") return { leave: v.leave };
  if (typeof v.ok === "boolean" && typeof v.value === "string") return { ok: v.ok, value: v.value, quiet: v.quiet === true };
  return null;
}
