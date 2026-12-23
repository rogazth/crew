import { useCallback, useEffect, useRef, useState } from "react";
import { DialogFooter, DialogHeader } from "./DialogParts";
import { Button, Overlay, TextInput } from "./kit";
import { failureText, showFailure } from "../lib/failure";
import type { Workspace, Worktree } from "../lib/types";
import { shortenPath } from "../lib/workspaces";
import { branchError } from "../lib/worktrees";

type Props = {
  workspace: Workspace;
  /** The repository the branch comes from (`branchBase`); the workspace's folder when absent. */
  base?: string | null;
  /** Why no branch can be made here: the dialog says so instead of asking for one. */
  blocked?: string | null;
  onCreate: (branch: string) => Promise<Worktree>;
  /** Made while the dialog was still open: closed first, it moves the window nowhere. */
  onCreated: (tree: Worktree) => void;
  onClose: () => void;
};

/** Where git will put it: crew's folder, one directory per branch. */
function preview(workspace: Workspace, base: string, branch: string): string {
  const repo = base.split("/").filter(Boolean).pop() ?? workspace.name;
  const slug = branch.trim().replace(/[^A-Za-z0-9._-]/g, "-") || "…";
  // One opened on a folder of the user's has no folder of its own to put them in yet.
  const root = workspace.root && workspace.path === workspace.root ? workspace.root : "~/.crew";
  return `${root}/worktrees/${repo}/${slug}`;
}

/** A branch name and nothing else; ↵ makes the worktree. */
export function NewWorktreeDialog({ workspace, base, blocked, onCreate, onCreated, onClose }: Props) {
  const [branch, setBranch] = useState("feat/");
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const input = useCallback((node: HTMLInputElement | null) => {
    field.current = node;
    if (!node) return;
    node.focus();
    node.setSelectionRange(node.value.length, node.value.length);
  }, []);

  // Closing does not stop git: what it answers later finds the dialog gone.
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const invalid = branchError(branch);

  async function submit() {
    if (invalid || busy) return;
    // Create disables as it spins and would drop the focus out of the dialog, and with it Escape.
    field.current?.focus();
    setBusy(true);
    try {
      const tree = await onCreate(branch.trim());
      if (open.current) onCreated(tree);
    } catch (error) {
      if (!open.current) {
        showFailure(`Could not create ${branch.trim()}`, error);
        return;
      }
      setFailure(failureText(error));
      setBusy(false);
    }
  }

  if (blocked)
    return (
      <Overlay onClose={onClose}>
        <DialogHeader mark={null} title="New worktree" onClose={onClose} />
        <p className="px-5 pb-5 text-[13px] text-text-muted" data-testid="worktree-blocked">
          {blocked}
        </p>
        <DialogFooter>
          <Button variant="primary" autoFocus onClick={onClose}>
            OK
          </Button>
        </DialogFooter>
      </Overlay>
    );

  return (
    <Overlay onClose={onClose}>
      <DialogHeader mark={null} title="New worktree" onClose={onClose} />
      <div className="flex flex-col gap-3 px-5 pb-5">
        <TextInput
          ref={input}
          value={branch}
          aria-label="Branch"
          placeholder="Branch"
          readOnly={busy}
          onChange={(event) => {
            setBranch(event.target.value);
            setFailure(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            // The press is spent here, so nothing behind the dialog hears it.
            event.preventDefault();
            event.stopPropagation();
            event.nativeEvent.stopImmediatePropagation();
            void submit();
          }}
        />
        <div className="flex flex-col gap-1 text-[12px] text-text-muted">
          <span className="truncate font-mono text-[11px]" title={workspace.path}>
            {shortenPath(preview(workspace, base || workspace.path, branch))}
          </span>
          {failure && <span data-error className="text-danger">{failure}</span>}
        </div>
      </div>
      <DialogFooter>
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" title="↵" loading={busy} disabled={Boolean(invalid)} onClick={() => void submit()}>
          Create
        </Button>
      </DialogFooter>
    </Overlay>
  );
}
