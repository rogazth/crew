import { useState } from "react";
import { Button } from "../../../kit/Button";
import { Field } from "../../../kit/Field";
import { matches, PHONE } from "../../../lib/media";
import { failureText } from "../../../lib/failure";
import { branchIn } from "../../../lib/newSession";
import { addTree } from "../../../state/worktrees";

/** Asks for a branch and makes a worktree on it. `onMade` hears its folder, unless the card was closed meanwhile. */
export function NewWorktree({ workspaceId, env, onMade }: { workspaceId: string; env: string; onMade: (path: string) => void }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [form, setForm] = useState<HTMLFormElement | null>(null);
  const branch = branchIn(typed);

  const make = async () => {
    if (!branch || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const path = await addTree(workspaceId, env, branch);
      if (form?.isConnected) onMade(path);
    } catch (failure) {
      setProblem(failureText(failure));
    }
    setBusy(false);
  };

  return (
    <form
      ref={setForm}
      aria-label="New worktree"
      className="flex w-72 flex-col gap-2 p-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        void make();
      }}
      // A menu takes the letters for looking through its lines.
      onKeyDown={(event) => event.key !== "Escape" && event.stopPropagation()}
    >
      <div className="flex gap-1.5">
        <Field
          autoFocus={!matches(PHONE)}
          aria-label="Branch name"
          placeholder="Branch name"
          value={typed}
          readOnly={busy}
          onChange={(event) => {
            setTyped(event.target.value);
            setProblem(null);
          }}
          className="flex-1"
        />
        <Button type="submit" look="main" busy={busy} disabled={!branch}>
          Create
        </Button>
      </div>
      {problem && (
        <p role="alert" className="px-1 text-small text-bad wrap-anywhere">
          {problem}
        </p>
      )}
    </form>
  );
}
