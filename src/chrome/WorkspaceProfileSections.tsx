// What the workspace says for every session and bot in it, over its settings page's General: the description
// (`crew_core::workspace::description`, what this project is) and the rules (`w3`, the orders). The user writes both
// here; a bot or a session of the user's writes them too when the user asks, through a card the user confirms (or a
// line in its chat with full access). Crew hands them to its bots every turn, to a subagent on its first, and to a
// session of the user's when it starts.
import { useEffect, useState } from "react";
import { Kept, RulesCard, Section } from "./SettingsSection";
import { useRules } from "../hooks/useRules";
import * as api from "../lib/api";
import { client } from "../lib/client";
import type { WorkspaceChanged } from "../lib/protocol";
import type { Workspace } from "../lib/types";

export function WorkspaceProfileSections({ workspace }: { workspace: Workspace }) {
  return (
    <>
      <Description workspace={workspace} />
      <Rules workspace={workspace} />
    </>
  );
}

/** Free text, kept when the edit ends; the repo's AGENTS.md and CLAUDE.md are read besides it. */
function Description({ workspace }: { workspace: Workspace }) {
  const [description, setDescription] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api
        .getWorkspaceProfile(workspace.id)
        .then((profile) => !cancelled && setDescription(profile.description))
        .catch(() => !cancelled && setError("The description could not be read."));
    void load();
    // A session writes it too, when the user asks: read again, so a save from here does not undo it.
    const off = client.on("workspace-changed", (payload) => {
      if ((payload as WorkspaceChanged).workspaceId === workspace.id) void load();
    });
    const offReconnect = client.onReconnect(() => void load());
    return () => {
      cancelled = true;
      off();
      offReconnect();
    };
  }, [workspace.id]);

  const keep = (text: string) => {
    setDescription(text);
    setError(null);
    api
      .saveWorkspaceProfile(workspace.id, { description: text, add: [], edit: [], remove: [] })
      .then((profile) => setDescription(profile.description))
      .catch((failure) => setError(failure instanceof Error ? failure.message : String(failure)));
  };

  return (
    <Section title="Description">
      <div className="rounded-xl bg-card px-4">
        {description === null && !error ? (
          <p className="py-3.5 text-[13px] text-text-muted">Reading…</p>
        ) : (
          <Kept
            value={description ?? ""}
            onKeep={keep}
            label="Description"
            onEmpty={() => description && keep("")}
            placeholder="What this project is. Orders go in Rules."
            className="block min-h-[132px] w-full py-3.5 text-[13.5px] leading-[21px]"
          />
        )}
      </div>
      <p className="mt-1.5 text-[11.5px] text-text-muted">
        What this project is, in a few lines. Every bot and session here reads it, besides the repo's AGENTS.md and CLAUDE.md. Orders for everyone go in Rules.
      </p>
      {error && <p className="mt-1.5 text-[12px] text-danger">{error}</p>}
    </Section>
  );
}

/** One rule a row, edited in place; emptied, it goes. */
function Rules({ workspace }: { workspace: Workspace }) {
  const rules = useRules({ kind: "workspace", id: workspace.id });
  return (
    <Section title="Rules">
      <RulesCard rules={rules} />
    </Section>
  );
}
