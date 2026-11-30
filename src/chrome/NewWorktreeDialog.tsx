import { useCallback, useState } from "react";
import { DialogFooter, DialogHeader } from "./DialogParts";
import { Button, Overlay, TextInput } from "./kit";
import type { Workspace } from "../lib/types";
import { shortenPath } from "../lib/workspaces";
import { branchError } from "../lib/worktrees";

type Props = {
  workspace: Workspace;
  onCreate: (branch: string, withBot: boolean) => Promise<void>;
  onClose: () => void;
};

/** Where git will put it: crew's folder, one directory per branch. */
function preview(workspace: Workspace, branch: string): string {
  const repo = workspace.path.split("/").filter(Boolean).pop() ?? workspace.name;
  const slug = branch.trim().replace(/[^A-Za-z0-9._-]/g, "-") || "…";
  return `~/.crew/worktrees/${repo}/${slug}`;
}

/** A branch name and nothing else; ↵ makes the worktree, ⌘↵ makes it and a bot to work in it. */
export function NewWorktreeDialog({ workspace, onCreate, onClose }: Props) {
  const [branch, setBranch] = useState("feat/");
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useCallback((node: HTMLInputElement | null) => {
    if (!node) return;
    node.focus();
    node.setSelectionRange(node.value.length, node.value.length);
  }, []);

  const invalid = branchError(branch);

  async function submit(withBot: boolean) {
    if (invalid || busy) return;
    setBusy(true);
    try {
      await onCreate(branch.trim(), withBot);
    } catch (error) {
      setFailure(String(error).replace(/^Error:\s*/, ""));
      setBusy(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <DialogHeader mark={null} title="New worktree" onClose={onClose} />
      <div className="flex flex-col gap-3 px-5 pb-5">
        <TextInput
          ref={input}
          value={branch}
          aria-label="Branch"
          placeholder="Branch"
          disabled={busy}
          onChange={(event) => {
            setBranch(event.target.value);
            setFailure(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            // The bot sheet this can open listens for ⌘↵ too; the press is spent here.
            event.preventDefault();
            event.stopPropagation();
            event.nativeEvent.stopImmediatePropagation();
            void submit(event.metaKey || event.ctrlKey);
          }}
        />
        <div className="flex flex-col gap-1 text-[12px] text-text-muted">
          <span className="truncate font-mono text-[11px]" title={workspace.path}>
            {shortenPath(preview(workspace, branch))}
          </span>
          {failure && <span data-error className="text-danger">{failure}</span>}
        </div>
      </div>
      <DialogFooter>
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" title="↵" loading={busy} disabled={Boolean(invalid)} onClick={() => void submit(false)}>
          Create
        </Button>
      </DialogFooter>
    </Overlay>
  );
}
