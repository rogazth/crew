// What the workspace says for every session and bot in it, in its settings dialog (WorkspaceDialog.tsx): the description
// (`crew_core::workspace::description`, what this project is); its rules (`w3`, the orders) are WorkspaceRulesEditor.tsx.
// The user writes it here; a bot or a session of the user's writes them too when the user asks, through a card the user confirms (or a
// line in its chat with full access). Crew hands them to its bots every turn, to a subagent on its first, and to a
// session of the user's when it starts.
import { useEffect, useState } from "react";
import { Kept, Section } from "./SettingsSection";
import * as api from "../lib/api";
import { client } from "../lib/client";
import type { WorkspaceChanged } from "../lib/protocol";
import { reloader } from "../lib/reloader";
import type { Workspace } from "../lib/types";

/** Free text, kept when the edit ends; the repo's AGENTS.md and CLAUDE.md are read besides it. `onSaved`: an edit was written. */
export function WorkspaceDescription({ workspace, onSaved }: { workspace: Workspace; onSaved?: () => void }) {
  const [description, setDescription] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Apart from a save's error: the next read that works takes it down.
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    const { load, stop } = reloader(() => api.getWorkspaceProfile(workspace.id), {
      loaded: (profile) => {
        setUnread(false);
        setDescription(profile.description);
      },
      failed: () => setUnread(true),
    });
    load();
    // A session writes it too, when the user asks: read again, so a save from here does not undo it.
    const off = client.on("workspace-changed", (payload) => {
      if ((payload as WorkspaceChanged).workspaceId === workspace.id) load();
    });
    const offReconnect = client.onReconnect(load);
    return () => {
      stop();
      off();
      offReconnect();
    };
  }, [workspace.id]);

  const keep = (text: string) => {
    setDescription(text);
    setError(null);
    api
      .saveWorkspaceProfile(workspace.id, { description: text, add: [], edit: [], remove: [] })
      .then((profile) => {
        setDescription(profile.description);
        onSaved?.();
      })
      .catch((failure) => setError(failure instanceof Error ? failure.message : String(failure)));
  };

  return (
    <Section title="Description">
      <div className="rounded-xl bg-card px-4">
        {description === null ? (
          // Never an empty field for what was not read: saving it would erase the description.
          <p className={`py-3.5 text-[13px] ${unread ? "text-danger" : "text-text-muted"}`}>
            {unread ? "The description could not be read." : "Reading…"}
          </p>
        ) : (
          <Kept
            value={description}
            onKeep={keep}
            label="Description"
            onEmpty={() => description && keep("")}
            placeholder={workspace.home ? "What you use Home for, in a few lines." : "What this workspace is about, in a few lines."}
            className="block min-h-[132px] w-full py-3.5 text-[13.5px] leading-[21px]"
          />
        )}
      </div>
      {error && <p className="mt-1.5 text-[12px] text-danger">{error}</p>}
    </Section>
  );
}
