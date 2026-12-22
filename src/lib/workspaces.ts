import { fuzzyMatch } from "./fuzzy";
import { providerLine } from "./providers";
import type { Session, Workspace } from "./types";

/** Last path segment, so picking `/Users/me/code/furry` proposes "furry". */
export function nameFromPath(path: string): string {
  const parts = path.replace(/\/+$/, "").split("/");
  return parts[parts.length - 1] ?? "";
}

/** The workspace on screen: the one saved, else the first project, else home. */
export function resolveActive(
  workspaces: Workspace[],
  activeId: string | null,
): Workspace | null {
  if (workspaces.length === 0) return null;
  return (
    workspaces.find((w) => w.id === activeId) ??
    workspaces.find((w) => !w.home) ??
    workspaces[0] ??
    null
  );
}

/** The workspace to show once `id` is gone: the first project left, else home. */
export function activeAfter(workspaces: Workspace[], id: string): string | null {
  const left = workspaces.filter((w) => w.id !== id);
  return (left.find((w) => !w.home) ?? left[0])?.id ?? null;
}

/** `name` on the workspace `id`; with `from`, only while it still reads that, so undoing one rename leaves a later one. */
export function named(workspaces: Workspace[], id: string, name: string, from?: string): Workspace[] {
  return workspaces.map((w) => (w.id === id && (from === undefined || w.name === from) ? { ...w, name } : w));
}

/** Inline rail filter. Matches the name first, then the path. */
export function filterWorkspaces(
  workspaces: Workspace[],
  query: string,
): Workspace[] {
  if (!query.trim()) return workspaces;
  const scored: { workspace: Workspace; score: number }[] = [];
  for (const workspace of workspaces) {
    const byName = fuzzyMatch(query, workspace.name);
    const byPath = byName ? null : fuzzyMatch(query, workspace.path);
    const hit = byName ?? byPath;
    if (hit) {
      scored.push({ workspace, score: hit.score + (byName ? 100 : 0) });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.workspace);
}

/**
 * Inline sidebar filter. Matches the name first, then the worktree `placeOf`
 * names (its branch or folder), then provider + model.
 */
export function filterSessions(
  sessions: Session[],
  query: string,
  placeOf?: (session: Session) => string | undefined,
): Session[] {
  if (!query.trim()) return sessions;
  const scored: { session: Session; score: number }[] = [];
  for (const session of sessions) {
    const byName = fuzzyMatch(query, session.name);
    const place = byName ? undefined : placeOf?.(session);
    const byPlace = place ? fuzzyMatch(query, place) : null;
    const byProvider = byName ?? byPlace ? null : fuzzyMatch(query, providerLine(session.provider, session.model));
    const hit = byName ?? byPlace ?? byProvider;
    if (hit) scored.push({ session, score: hit.score + (byName ? 100 : byPlace ? 50 : 0) });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.session);
}


/** Sessions open without prompting, so they start with this name until their provider or the user names them. */
export const PLACEHOLDER_SESSION_NAME = "New session";

/** The home prefix says nothing about the folder; `~` keeps the tail visible. */
export function shortenPath(path: string): string {
  return path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
}

/** Whole characters as people count them: an emoji or a flag is one. */
const LETTERS = new Intl.Segmenter();

/** Up to two initials from the folder name: `storefront-api` → SA, `crew` → C. */
export function workspaceMark(name: string): string {
  const words = name.split(/[\s\-_.]+/).filter(Boolean);
  const initials = words.slice(0, 2).map((word) => LETTERS.segment(word).containing(0)?.segment ?? "");
  return initials.join("").toUpperCase() || "?";
}
