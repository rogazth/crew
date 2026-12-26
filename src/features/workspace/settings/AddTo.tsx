import { useState } from "react";
import { Page, PageHead } from "../../../kit/Page";
import { envOf, LOCAL } from "../../../lib/client/registry";
import { failureText } from "../../../lib/failure";
import { keyOf } from "../../../lib/newWorkspace";
import type { RepoSource } from "../../../lib/protocol";
import { machineName } from "../../../state/machines";
import { goInSettings } from "../../../state/settings";
import { addFolder, removeFolder, useFoldersOf } from "../../../state/workspaceFolders";
import { BrowseFolders } from "../pages/BrowseFolders";
import { FromGithub } from "../pages/FromGithub";
import { useWanted } from "./useWanted";

const back = { name: "Folders", go: () => goInSettings(null) };
const nameOf = ({ url, path }: RepoSource) => (url ? keyOf(url) : (path ?? "").replace(/(?<=.)\/+$/, ""));

/** Inside Folders: what can be added, from a machine or from GitHub. A pick puts it in at once, and another takes it out. */
export function AddTo({ workspaceId, from }: { workspaceId: string; from: "folders" | "github" }) {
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
  const title = from === "github" ? "From GitHub" : envId === LOCAL ? "Add folder" : `Add folder on ${machineName(envId)}`;
  return (
    <Page label={title}>
      <PageHead title={title} back={back} />
      {problem && (
        <p role="alert" className="mt-3 text-label text-bad wrap-anywhere">
          {problem}
        </p>
      )}
      <div className="mt-5 flex flex-col">{from === "github" ? <FromGithub {...add} onAdd={turn} onDone={back.go} /> : <BrowseFolders {...add} />}</div>
    </Page>
  );
}
