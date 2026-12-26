import { useEffect, useState } from "react";
import { Button } from "../../../kit/Button";
import { CancelEdit } from "../../../kit/CancelEdit";
import { EditFoot } from "../../../kit/EditFoot";
import { Field, TextField } from "../../../kit/Field";
import { Form, FormField } from "../../../kit/Form";
import { Page, PageHead } from "../../../kit/Page";
import { drawnUpload } from "../../../lib/drawnPicture";
import { failureText } from "../../../lib/failure";
import { pickImage, readUpload } from "../../../lib/iconUpload";
import type { IconFile } from "../../../lib/protocol";
import { saveProfile, useWatchedProfile } from "../../../state/workspaceProfile";
import { imagesFor, renameWorkspace, saveWorkspaceImage, setWorkspaceIcon, useWorkspaces } from "../../../state/workspaces";
import { PicturePicker, type Pick } from "../PicturePicker";
import { DeleteWorkspace } from "./DeleteWorkspace";
import { discard, leaving, stay, type, useEdit, type General as Typed } from "./edit";

/** What a workspace is called, how it looks and what it is about. */
export function General({ workspaceId }: { workspaceId: string }) {
  const workspace = useWorkspaces((state) => state.list.find((row) => row.id === workspaceId));
  const profile = useWatchedProfile(workspaceId);
  const typed = useEdit((state) => (state.typed?.of === "general" ? state.typed : null));
  const asking = useEdit((state) => state.asking !== null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  if (!workspace) return null;

  const read = typeof profile === "object";
  const was = typed?.was ?? { name: workspace.name, description: read ? profile.description : "" };
  const now = typed?.now ?? was;
  const changed = now.name.trim() !== was.name || now.description.trim() !== was.description;
  const change = (part: Partial<Typed>) => {
    setProblem(undefined);
    type({ of: "general", was, now: { ...now, ...part } });
  };
  const save = async () => {
    if (!changed || saving || !now.name.trim()) return;
    setSaving(true);
    try {
      if (now.name.trim() !== was.name) await renameWorkspace(workspaceId, now.name.trim());
      if (now.description.trim() !== was.description) await saveProfile(workspaceId, { description: now.description.trim() });
      type(null);
    } catch (failure) {
      setProblem(failureText(failure));
    }
    setSaving(false);
  };

  return (
    <Page label="General">
      <PageHead title="General" />
      {!workspace.home && <Picture workspaceId={workspaceId} name={workspace.name} />}
      <div
        className="mt-6"
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          if (!(event.metaKey || event.ctrlKey || event.target instanceof HTMLInputElement)) return;
          event.preventDefault();
          void save();
        }}
      >
        <Form>
          {!workspace.home && (
            <FormField name="Name">
              <Field maxLength={80} value={now.name} onChange={(event) => change({ name: event.target.value })} />
            </FormField>
          )}
          <FormField name="Description">
            <TextField
              className="min-h-23"
              placeholder={read ? "What happens in this workspace?" : profile === "failed" ? "Could not be read" : ""}
              disabled={!read}
              value={now.description}
              onChange={(event) => change({ description: event.target.value })}
            />
          </FormField>
        </Form>
        <EditFoot stays={changed} problem={problem} notice={null} asking={asking}>
          {changed && <CancelEdit question="Discard changes?" asking={asking} onLeave={() => void leaving(() => type(null))} onStay={stay} onDiscard={discard} />}
          <Button look={changed ? "main" : "raised"} busy={saving} disabled={!changed || !now.name.trim()} onClick={() => void save()}>
            Save
          </Button>
        </EditFoot>
      </div>
      {!workspace.home && <DeleteWorkspace workspaceId={workspaceId} name={workspace.name} />}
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
    <div className="mt-5">
      <PicturePicker row name={name} words={name} url={url} found={found} onPick={(one) => void pick(one)} onChoose={() => void choose()} />
      {problem && (
        <p role="alert" className="mt-3 text-label text-bad wrap-anywhere">
          {problem}
        </p>
      )}
    </div>
  );
}
