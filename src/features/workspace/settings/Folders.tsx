import { Menu } from "@base-ui/react/menu";
import { useState } from "react";
import { Button } from "../../../kit/Button";
import { Card, CardRow } from "../../../kit/Card";
import { Icon } from "../../../kit/Icon";
import { IconButton } from "../../../kit/IconButton";
import { MenuItem, MenuPopup } from "../../../kit/Menu";
import { Note } from "../../../kit/Note";
import { Page, PageHead } from "../../../kit/Page";
import { passFocus } from "../../../kit/passFocus";
import { Spinner } from "../../../kit/Signal";
import { envOf } from "../../../lib/client/registry";
import { failureText } from "../../../lib/failure";
import { open as openSystemWindow } from "../../../lib/host";
import { isHere } from "../../../state/machines";
import { goInSettings, useSettings } from "../../../state/settings";
import { addFolder, removeFolder, retryFolder, useFoldersOf, useTooOld, type HeldFolder } from "../../../state/workspaceFolders";
import { folderWords } from "../pages/words";
import { AddTo } from "./AddTo";

/** The folders and repositories a workspace works with, on the machines it is on. */
export function Folders({ workspaceId }: { workspaceId: string }) {
  const inside = useSettings((state) => state.inside);
  if (inside === "github" || inside === "folders") return <AddTo key={inside} workspaceId={workspaceId} from={inside} />;
  return <Listed workspaceId={workspaceId} />;
}

function Listed({ workspaceId }: { workspaceId: string }) {
  const folders = useFoldersOf(workspaceId);
  const old = useTooOld(workspaceId);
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
  return (
    <Page label="Folders" lands>
      <PageHead title="Folders">
        {old === null && (
          <Menu.Root modal={false}>
            <Menu.Trigger render={<Button icon="plus" />}>
              Add
              <Icon name="chevron-down" size={14} className="text-t3" />
            </Menu.Trigger>
            <MenuPopup align="end">
              <MenuItem icon="folder" onClick={() => void choose()}>
                {folderWords(envOf(workspaceId))}
              </MenuItem>
              <MenuItem icon="github" onClick={() => goInSettings("github")}>
                GitHub
              </MenuItem>
            </MenuPopup>
          </Menu.Root>
        )}
      </PageHead>
      <div className="mt-5 flex flex-col gap-4">
        {problem && (
          <p role="alert" className="text-label text-bad wrap-anywhere">
            {problem}
          </p>
        )}
        {folders.length === 0 && <Note>No folders yet</Note>}
        <Card role="list" aria-label="Folders and repositories">
          {folders.map((folder) => (
            <FolderRow key={folder.key} folder={folder} old={old !== null} onRetry={() => run(() => retryFolder(workspaceId, folder))} onRemove={() => run(() => removeFolder(workspaceId, folder))} />
          ))}
        </Card>
        {old !== null && <Note>Update Crew on {old} to add more</Note>}
      </div>
    </Page>
  );
}

function FolderRow({ folder, old, onRetry, onRemove }: { folder: HeldFolder; /** Its machine can't take it out. */ old: boolean; onRetry: () => Promise<unknown>; onRemove: () => Promise<unknown> }) {
  const { github, name, fact, bad, busy, detail, retry, remove } = folder;
  const [at, setAt] = useState<"retry" | "remove" | null>(null);
  const press = async (which: "retry" | "remove", work: () => Promise<unknown>) => {
    setAt(which);
    await work();
    setAt(null);
  };
  return (
    <CardRow role="listitem" lead={github ? "github" : "folder"} name={name} fact={/^[~/]/.test(fact) ? <Path of={fact} /> : fact} bad={bad} title={detail}>
      {busy && <Spinner />}
      {retry && (
        <Button small busy={at === "retry"} onClick={() => void press("retry", onRetry)}>
          Try again
        </Button>
      )}
      {!old && (
        <IconButton
          icon="x"
          label={`Remove ${name}`}
          tip="Remove"
          className="-mr-1"
          disabled={at !== null || remove === null}
          onClick={(event) => {
            passFocus(event.currentTarget);
            void press("remove", onRemove);
          }}
        />
      )}
    </CardRow>
  );
}

/** A long one is cut in the middle: where it starts and what it ends in both stay. */
function Path({ of }: { of: string }) {
  const at = of.lastIndexOf("/");
  return (
    <span className="flex min-w-0">
      <span className="truncate">{of.slice(0, at)}</span>
      <span className="max-w-[70%] flex-none truncate">{of.slice(at)}</span>
    </span>
  );
}
