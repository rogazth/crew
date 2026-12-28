import { useState, type ReactNode } from "react";
import { Page, PageHead } from "../../../kit/Page";
import { envOf, LOCAL } from "../../../lib/client/registry";
import { failureText } from "../../../lib/failure";
import { leftKey } from "../../../lib/left";
import { keyOf } from "../../../lib/newWorkspace";
import type { RepoSource } from "../../../lib/protocol";
import { machineName } from "../../../state/machines";
import { goInSettings } from "../../../state/settings";
import { addFolder, removeFolder, useFoldersOf } from "../../../state/workspaceFolders";
import { useBrowse } from "../pages/browse";
import { BrowseFolders } from "../pages/BrowseFolders";
import { FromRepository } from "../pages/FromRepository";
import { useWanted } from "./useWanted";

const back = { name: "Context", go: () => goInSettings(null) };
const ADD = "Add repository";
const nameOf = ({ url, path }: RepoSource) => (url ? keyOf(url) : (path ?? "").replace(/(?<=.)\/+$/, ""));

/** Inside Context: what can be added, from a machine or from any git. A pick puts it in at once, and another takes it out. */
export function AddTo({ workspaceId, from }: { workspaceId: string; from: "folders" | "repository" }) {
  const envId = envOf(workspaceId);
  const folders = useFoldersOf(workspaceId);
  const [problem, setProblem] = useState<string | null>(null);
  // Picked, until the workspace says it.
  const { wanted, during } = useWanted();

  const heldBy = (source: RepoSource) => folders.find(({ keys, detail }) => (source.url ? keys.some((key) => keyOf(key) === keyOf(source.url!)) : detail === nameOf(source)));
  const turn = async (source: RepoSource): Promise<boolean> => {
    const name = nameOf(source);
    if (name in wanted) return false;
    const held = heldBy(source);
    setProblem(null);
    return during(name, !held, () =>
      (held ? removeFolder(workspaceId, held) : addFolder(workspaceId, source, envId)).then(
        () => true,
        (failure: unknown) => {
          setProblem(failureText(failure));
          return false;
        },
      ),
    );
  };
  const add = {
    envId,
    has: (source: RepoSource) => wanted[nameOf(source)] ?? heldBy(source) !== undefined,
    onToggle: (source: RepoSource) => void turn(source),
    onLook: () => setProblem(null),
  };
  // Each folder that is gone into, and its way back.
  const folder = useBrowse((browse) => browse.folder);
  const draw = (title: string, of: string, body: ReactNode, inner?: { onBack: (() => void) | null }) => (
    <Page key={inner && of} label={title} of={leftKey("settings", "inside", from, of)}>
      <PageHead title={title} back={inner?.onBack ? { name: ADD, go: inner.onBack } : back} />
      {problem && (
        <p role="alert" className="mt-3 text-label text-bad wrap-anywhere">
          {problem}
        </p>
      )}
      <div className="mt-5 flex flex-col">{body}</div>
    </Page>
  );
  if (from === "folders") return draw(envId === LOCAL ? "Link folder" : `Link folder on ${machineName(envId)}`, folder, <BrowseFolders {...add} />);
  return (
    <FromRepository {...add} onAdd={turn} onDone={back.go}>
      {({ at, title, onBack, children }) => draw(title ?? ADD, at, children, { onBack })}
    </FromRepository>
  );
}
