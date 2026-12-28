import { Button } from "../../kit/Button";
import { machineName } from "../../state/machines";
import { lookOf, searchAgain, useSearch } from "../../state/search";

const all = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** What is missing of what was found, at the foot: over a list that may be long, nothing moves for it. */
export function Untold({ workspaceId }: { workspaceId: string }) {
  const off = useSearch((state) => lookOf(state, workspaceId).off);
  const failed = useSearch((state) => lookOf(state, workspaceId).failed);
  const cut = useSearch((state) => lookOf(state, workspaceId).landed?.cut ?? false);
  const kind = useSearch((state) => lookOf(state, workspaceId).kind);
  // With nothing in the list, the list says it.
  const problem = useSearch((state) => {
    const { landed } = lookOf(state, workspaceId);
    return landed?.sections.some(({ of }) => kind === "all" || of === kind) ? landed.problem : null;
  });
  const said = [
    off.length > 0 && `${all(off.map(machineName))} ${off.length > 1 ? "are" : "is"} off`,
    failed.length > 0 && `${all(failed.map(machineName))} could not search`,
    problem !== null && kind !== "messages" && `In files: ${problem}`,
    cut && kind !== "messages" && "There is more in files. Write more of it to see less",
  ].filter((one) => one !== false);
  if (said.length === 0) return null;
  return (
    <p role="status" className="mx-auto flex min-h-9 w-full max-w-(--column-width) flex-none items-center gap-2 px-[calc(var(--inset)+8px)] py-1 text-label text-t3">
      {said.join(". ")}
      {failed.length > 0 && (
        <Button small look="quiet" onClick={() => searchAgain(workspaceId)}>
          Try again
        </Button>
      )}
    </p>
  );
}
