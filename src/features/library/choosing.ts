import type { KeyboardEvent } from "react";
import { arrowGrid } from "../../kit/arrowGrid";
import type { Carried } from "../../lib/carry";
import { carriedBy } from "../../state/carry";
import { keyToPick, takeFrom, unpick } from "../../state/picked";
import { useWorkspaceLibrary, type Entry, type Scope } from "../../state/workspaceLibrary";

/** One that is gone is nowhere. */
export const canCarry = (file: Entry): boolean => !file.missing;

export const thingOf = ({ envId, path, name, size, sentAt, id }: Entry): Carried => ({ envId, path, name, size, at: sentAt, folder: false, library: id });

const keysOf = (scope: Scope) => useWorkspaceLibrary.getState()[scope]?.keys ?? [];

/** Those a menu or a drag of one of them is of: all that are chosen with it. */
export function filesWith(scope: Scope, key: string): Entry[] {
  const { entries = {} } = useWorkspaceLibrary.getState()[scope] ?? {};
  return takeFrom(scope, keysOf(scope), key).flatMap((one) => (entries[one] ? [entries[one]] : []));
}

/** While its files show they can be carried. Left, none stays chosen. */
export function whileShown(scope: Scope): () => void {
  const stop = carriedBy(scope, ({ dataset }) => filesWith(scope, dataset.key!).filter(canCarry).map(thingOf));
  return () => {
    stop();
    unpick(scope);
  };
}

/** The arrows go through the files, and with ⇧ choose what they pass. */
export function pressKeys(event: KeyboardEvent<HTMLElement>, scope: Scope) {
  const at = () => document.activeElement?.closest<HTMLElement>("[data-key]")?.dataset.key ?? null;
  const from = at();
  arrowGrid(event);
  const to = at();
  keyToPick(event, scope, keysOf(scope), { from, to: to === from ? null : to });
}
