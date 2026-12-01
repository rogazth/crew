import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "../lib/api";
import { client } from "../lib/client";
import { changesMemoryOf } from "../lib/memory";
import { ruleChanges, ruleRows, type RuleChanges, type RuleRow } from "../lib/rules";
import type { Rule, WorkspaceChanged } from "../lib/protocol";

/** Whose entries: a bot's memory, which it writes too, or a workspace's rules, which a session writes only when the user asks. */
export type RulesOwner = { kind: "bot" | "workspace"; id: string };

const read = (owner: RulesOwner): Promise<Rule[]> =>
  owner.kind === "bot" ? api.getBotRules(owner.id).then((r) => r.rules) : api.getWorkspaceProfile(owner.id).then((p) => p.rules);

const write = (owner: RulesOwner, changes: RuleChanges & { own?: string[] }): Promise<Rule[]> =>
  owner.kind === "bot"
    ? api.saveBotRules(owner.id, changes).then((r) => r.rules)
    : api.saveWorkspaceProfile(owner.id, changes).then((p) => p.rules);

/**
 * Entries as their editor shows them: read when it opens, and again whenever the daemon says the
 * bot's row changed (the bot learned something, the dreaming ran, another window saved), and each
 * change written as it is made, by id, so an entry written meanwhile survives. `owner` null is a
 * bot being made, which has none yet.
 */
export function useRules(owner: RulesOwner | null) {
  const kind = owner?.kind ?? null;
  const id = owner?.id ?? null;
  const [rows, setRows] = useState<RuleRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What is stored, for the next write to diff against while the last is in flight.
  const saved = useRef<Rule[]>([]);

  useEffect(() => {
    if (!kind || !id) return;
    let cancelled = false;
    let first = true;
    const load = () =>
      read({ kind, id })
        .then((rules) => {
          if (cancelled) return;
          saved.current = rules;
          // The first read makes the rows; a later one keeps each row's key so nothing remounts under the caret.
          setRows((prev) => (first || !prev ? ruleRows(rules) : merge(rules, prev)));
          first = false;
        })
        .catch(() => !cancelled && setError(kind === "bot" ? "The memory could not be read." : "The rules could not be read."));
    void load();
    // A bot's list changes without the window (it learned something, the dreaming ran), and a workspace's when a
    // session writes a rule for the user; each listens to its own event and ignores the other.
    const offSession = client.on("session-updated", (payload) => {
      if (kind === "bot" && changesMemoryOf(id, payload)) void load();
    });
    const offWorkspace = client.on("workspace-changed", (payload) => {
      if (kind === "workspace" && (payload as WorkspaceChanged).workspaceId === id) void load();
    });
    const offReconnect = client.onReconnect(() => void load());
    return () => {
      cancelled = true;
      offSession();
      offWorkspace();
      offReconnect();
    };
  }, [kind, id]);

  /** Shows `next` at once and writes what changed; refused, the rows stay as typed and `error` says why. */
  const commit = useCallback(
    async (next: RuleRow[]) => {
      setRows(next);
      setError(null);
      const changes = kind && id ? ruleChanges(saved.current, next) : null;
      if (!kind || !id || !changes) return;
      try {
        const written = await write({ kind, id }, changes);
        saved.current = written;
        // A row still being typed into keeps its text; the rest are what is stored now, the bot's included.
        setRows((prev) => (prev ? merge(written, prev) : prev));
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : String(failure));
      }
    },
    [kind, id],
  );

  /** A learned entry becomes the user's: only that changes. */
  const own = useCallback(
    async (entry: string) => {
      if (kind !== "bot" || !id) return;
      setError(null);
      try {
        const written = await write({ kind, id }, { add: [], edit: [], remove: [], own: [entry] });
        saved.current = written;
        setRows((prev) => (prev ? merge(written, prev) : prev));
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : String(failure));
      }
    },
    [kind, id],
  );

  return { rows, error, commit, own };
}

/** The stored rules in the rows' order, keeping each row's key so nothing remounts under the caret; an empty new row stays. */
function merge(stored: Rule[], rows: RuleRow[]): RuleRow[] {
  const fresh = ruleRows(stored);
  const keyOf = new Map(rows.flatMap((row) => (row.id ? [[row.id, row.key] as const] : [])));
  const unsaved = rows.filter((row) => row.id === null && !row.text.trim());
  // A row added a moment ago is stored now: it takes the id the daemon gave it, at the end.
  return [...fresh.map((row) => ({ ...row, key: keyOf.get(row.id!) ?? row.key })), ...unsaved];
}
