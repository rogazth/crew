import { useEffect, useState } from "react";
import { Field } from "../../../kit/Field";
import { Page, PageHead } from "../../../kit/Page";
import { drawnUpload } from "../../../lib/drawnPicture";
import { failureText } from "../../../lib/failure";
import { pickImage, readUpload } from "../../../lib/iconUpload";
import type { IconFile } from "../../../lib/protocol";
import { imagesFor, renameWorkspace, saveWorkspaceImage, setWorkspaceIcon, useWorkspaces } from "../../../state/workspaces";
import { PicturePicker, type Pick } from "../PicturePicker";
import { DeleteWorkspace } from "./DeleteWorkspace";
import { SavedField } from "./SavedField";

/** What a workspace is called and how it looks. */
export function General({ workspaceId }: { workspaceId: string }) {
  const workspace = useWorkspaces((state) => state.list.find((row) => row.id === workspaceId));
  if (!workspace) return null;
  return (
    <Page label="General">
      <PageHead title="General" />
      <Picture workspaceId={workspaceId} name={workspace.name} />
      <div className="mt-6">
        <SavedField of="name" name="Name" saved={workspace.name} needed onSave={(name) => renameWorkspace(workspaceId, name)}>
          {(field) => <Field maxLength={80} {...field} />}
        </SavedField>
      </div>
      <DeleteWorkspace workspaceId={workspaceId} name={workspace.name} />
    </Page>
  );
}

function Picture({ workspaceId, name }: { workspaceId: string; name: string }) {
  const url = useWorkspaces((state) => state.icons[workspaceId]?.image ?? null);
  const [found, setFound] = useState<IconFile[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let here = true;
    void imagesFor(workspaceId).then((images) => here && setFound(images));
    return () => void (here = false);
  }, [workspaceId]);
  const run = async (work: () => Promise<unknown>) => {
    setProblem(null);
    await work().catch((failure: unknown) => setProblem(failureText(failure)));
  };
  const pick = (one: Pick) =>
    run(() => {
      if (one === "initials") return setWorkspaceIcon({ id: workspaceId, choice: "initials" });
      if ("path" in one) return setWorkspaceIcon({ id: workspaceId, choice: "repo", path: one.path });
      return saveWorkspaceImage(workspaceId, drawnUpload(one.words));
    });
  const choose = () =>
    run(async () => {
      const file = await pickImage();
      if (file) await saveWorkspaceImage(workspaceId, await readUpload(file));
    });
  return (
    <div role="group" aria-label="Picture" className="mt-5 grid gap-2">
      <span aria-hidden className="leading-5 font-medium text-t1">
        Picture
      </span>
      <PicturePicker name={name} words={name} url={url} found={found} onPick={(one) => void pick(one)} onChoose={() => void choose()} />
      {problem && (
        <p role="alert" className="mt-1 text-label text-bad wrap-anywhere">
          {problem}
        </p>
      )}
    </div>
  );
}
