import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AddCard, type Way } from "../../../kit/AddCard";
import { AppRow, AppRows, AppTile } from "../../../kit/AppRow";
import { Button } from "../../../kit/Button";
import { dropZone, type Brought } from "../../../kit/drop";
import { TextField } from "../../../kit/Field";
import { FolderArt } from "../../../kit/FolderArt";
import { IconButton } from "../../../kit/IconButton";
import { Page, PageHead, PagePart } from "../../../kit/Page";
import { passFocus } from "../../../kit/passFocus";
import { Spinner } from "../../../kit/Signal";
import { envOf } from "../../../lib/client/registry";
import { failureText } from "../../../lib/failure";
import { leftKey } from "../../../lib/left";
import { open as openSystemWindow, pathForFile } from "../../../lib/host";
import { isHere, machineName } from "../../../state/machines";
import { goInSettings, useSettings } from "../../../state/settings";
import { addFolder, removeFolder, retryFolder, useFoldersOf, useCanChange, type HeldFolder } from "../../../state/workspaceFolders";
import { saveProfile, useWatchedProfile } from "../../../state/workspaceProfile";
import { GitMark } from "../git/GitMark";
import { RepoArt } from "../git/RepoArt";
import { CutPath } from "../pages/CutPath";
import { ABOUT, DROP_FOLDER, folderWords, REPOSITORY } from "../pages/words";
import { Sources } from "../Sources";
import { AddTo } from "./AddTo";
import { SavedField } from "./SavedField";

const LINKS = "Folders and repositories";

/** What agents know of the work: what the person tells them, and the folders and repositories it is in, on the machines it is on. */
export function Context({ workspaceId }: { workspaceId: string }) {
  const inside = useSettings((state) => state.inside);
  if (inside === "repository" || inside === "folders") return <AddTo key={inside} workspaceId={workspaceId} from={inside} />;
  return (
    <Page label="Context" of={leftKey("settings", "context")} lands>
      <PageHead title="Context" />
      <div className="mt-5">
        <Description workspaceId={workspaceId} />
      </div>
      <Links workspaceId={workspaceId} />
    </Page>
  );
}

function Description({ workspaceId }: { workspaceId: string }) {
  const profile = useWatchedProfile(workspaceId);
  const read = typeof profile === "object";
  return (
    <SavedField of="description" name="Description" saved={read ? profile.description : ""} onSave={(description) => saveProfile(workspaceId, { description })}>
      {(field) => <TextField className="min-h-23" placeholder={read ? ABOUT : profile === "failed" ? "Could not be read" : ""} disabled={!read} {...field} />}
    </SavedField>
  );
}

function Links({ workspaceId }: { workspaceId: string }) {
  const folders = useFoldersOf(workspaceId);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setProblem(null);
    await work().catch((failure: unknown) => setProblem(failureText(failure)));
  };
  const choose = () =>
    run(async () => {
      const envId = envOf(workspaceId);
      // The system's own window shows only this computer's.
      if (!(await isHere(envId))) return goInSettings("folders");
      const picked = await openSystemWindow({ directory: true, multiple: true });
      for (const path of typeof picked === "string" ? [picked] : (picked ?? [])) await addFolder(workspaceId, { path }, envId);
    });
  const dropped = useEffectEvent(({ folders: brought }: Brought) =>
    run(async () => {
      const envId = envOf(workspaceId);
      if (brought.length === 0) return;
      if (!(await isHere(envId))) throw new Error(`${machineName(envId)} can’t open a folder of this computer`);
      for (const folder of brought) await addFolder(workspaceId, { path: pathForFile(folder) }, envId);
    }),
  );
  const none = folders.length === 0;
  const list = useRef<HTMLDivElement>(null);
  const able = useCanChange(workspaceId);
  useEffect(() => {
    const page = list.current?.closest("[role=region]");
    if (page && able) return dropZone(page, { takes: ({ is }) => (is === "outside" ? DROP_FOLDER : null), drop: (_, __, brought) => void (brought && dropped(brought)) });
  }, [able, none]);

  const ways: Way[] = [
    { icon: "folder", name: folderWords(envOf(workspaceId)), go: () => void choose() },
    { icon: "link", name: REPOSITORY, go: () => goInSettings("repository") },
  ];
  const [folder, repository] = ways as [Way, Way];
  const said = problem && (
    <p role="alert" className="text-label text-bad wrap-anywhere">
      {problem}
    </p>
  );
  if (none)
    return (
      <div ref={list} className="mt-6 flex flex-col gap-4">
        {said}
        {able && (
          <Sources
            ways={[
              { ...folder, art: <FolderArt size={56} /> },
              { ...repository, art: <RepoArt />, still: true },
            ]}
          />
        )}
      </div>
    );
  return (
    <div ref={list}>
      <PagePart name={LINKS} actions={able && <AddCard part hint="Search" rows={[]} ways={ways} onAdd={() => {}} />}>
        {said}
        <AppRows label={LINKS}>
          {folders.map((one) => (
            <FolderRow key={one.key} folder={one} fixed={!able} onRetry={() => run(() => retryFolder(workspaceId, one))} onRemove={() => run(() => removeFolder(workspaceId, one))} />
          ))}
        </AppRows>
      </PagePart>
    </div>
  );
}

function FolderRow({ folder, fixed, onRetry, onRemove }: { folder: HeldFolder; /** It can't be taken out. */ fixed: boolean; onRetry: () => Promise<unknown>; onRemove: () => Promise<unknown> }) {
  const { git, name, fact, bad, busy, detail, retry, remove } = folder;
  const [at, setAt] = useState<"retry" | "remove" | null>(null);
  const press = async (which: "retry" | "remove", work: () => Promise<unknown>) => {
    setAt(which);
    await work();
    setAt(null);
  };
  return (
    <AppRow logo={<AppTile>{git ? <GitMark of={git} size={17} /> : <FolderArt size={20} />}</AppTile>} name={name} line={/^[~/]/.test(fact) ? <CutPath of={fact} /> : fact} bad={bad} title={detail}>
      {busy && <Spinner />}
      {retry && (
        <Button small busy={at === "retry"} onClick={() => void press("retry", onRetry)}>
          Try again
        </Button>
      )}
      {!fixed && (
        <IconButton
          icon="x"
          label={`Remove ${name}`}
          tip="Remove"
          disabled={at !== null || remove === null}
          onClick={(event) => {
            passFocus(event.currentTarget);
            void press("remove", onRemove);
          }}
        />
      )}
    </AppRow>
  );
}
