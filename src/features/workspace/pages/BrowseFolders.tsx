import { useEffect } from "react";
import { Button } from "../../../kit/Button";
import { FolderArt } from "../../../kit/FolderArt";
import { Note } from "../../../kit/Note";
import { PickList } from "../../../kit/PickList";
import { Spinner } from "../../../kit/Signal";
import { complete, foldersIn, holdsHome, parentOf, SHOWN, stepsTo } from "../../../lib/folders";
import type { RepoSource } from "../../../lib/protocol";
import { homeOn } from "../../../state/machines";
import { folderHere, goTo, openFolders, typeInFolders, useBrowse } from "./browse";
import type { AddFromProps } from "./FromRepository";

/** The folders of a machine that is not this computer, whose own window shows only its own. A repository is picked; any other folder opens, and the
 *  one it is in can be linked: by a button beside its path, or by whoever draws what is around, when picks are only chosen. */
export function BrowseFolders({ envId, has, chosen, onToggle, onLook, onGo }: AddFromProps) {
  const browse = useBrowse();
  const { query, find, slow, failure } = browse;
  useEffect(() => void openFolders(envId), [envId]);

  const home = homeOn(envId);
  const { here, known } = folderHere(browse, envId, home);
  const listing = known ? browse.listing : null;
  const ready = browse.ready && browse.envId === envId;
  const go = (path: string) => {
    onLook();
    goTo(path);
  };
  const found = slow ? [] : foldersIn(listing?.entries ?? [], find);
  const entries = found.slice(0, SHOWN);
  const entryAt = (path: string) => (ready ? entries.find((entry) => entry.path === path) : undefined);
  const marksOf = (source: RepoSource, repo: boolean) => (chosen ? { on: chosen(source), said: has(source) ? "Linked" : undefined, off: repo && has(source) } : { on: has(source) });
  const toggle = (path: string) => ready && !holdsHome(path, home) && onToggle({ path });

  return (
    <PickList
      label="Folders"
      hint="Search, or paste a path"
      query={query}
      onQuery={(text) => {
        onLook();
        typeInFolders(text);
      }}
      view={`${here}\n${find}`}
      choices={entries.map((entry) => ({ id: entry.path, name: entry.name, icon: { logo: <FolderArt size={18} /> }, opens: !entry.repo, passes: holdsHome(entry.path, home), ...marksOf({ path: entry.path }, entry.repo) }))}
      several={!chosen}
      onMark={toggle}
      // Nothing is lit before it is looked for: what is chosen is then the folder it is in.
      starts={find !== ""}
      onPick={(path, again) => {
        const entry = entryAt(path);
        if (entry && !(chosen && again)) (entry.repo ? toggle : go)(path);
      }}
      onOpen={(path) => entryAt(path) && go(path)}
      onLeave={() => go(parentOf(here))}
      onComplete={(path) => {
        const entry = entryAt(path);
        const text = entry && complete(query, entry.name);
        if (text) typeInFolders(text);
        else if (entry) go(path);
      }}
      {...(!chosen && { onChoose: (path: string | null) => (path === null || entryAt(path)) && toggle(path ?? here) })}
      onGo={onGo}
      head={
        here.startsWith("/") &&
        (listing || !query) && <Path path={here} home={home} added={has({ path: here })} onToggle={!chosen && listing && ready && !holdsHome(here, home) ? () => toggle(here) : null} onGo={go} />
      }
    >
      {slow ? (
        <Note>
          <span data-waits="" className="flex items-center gap-2 text-t3">
            <Spinner />
            Reading this folder
          </span>
        </Note>
      ) : (
        <>
          {failure && <Note>{failure}</Note>}
          {listing && found.length === 0 && <Note>{find ? `No folder called “${find}” here` : "No folders in here"}</Note>}
          {listing?.more ? (
            <Note>There are too many folders in here to list them all. If one is missing, paste its path.</Note>
          ) : (
            found.length > SHOWN && <Note>{`${SHOWN} of ${found.length.toLocaleString("en")} folders. Search to find the others.`}</Note>
          )}
        </>
      )}
    </PickList>
  );
}

/** Where it is: each folder on the way takes back to it. A long way keeps its start and its end. */
function Path({ path, home, added, onToggle, onGo }: { path: string; home: string | null; added: boolean; /** Null: it is not linked from here, it is not known, or it can't be in a workspace. */ onToggle: (() => void) | null; onGo: (path: string) => void }) {
  const way = stepsTo(path, home);
  const steps = way.length > 4 ? [way[0]!, { name: "…", path: way.at(-3)!.path }, ...way.slice(-2)] : way;
  return (
    <div className="flex h-7 flex-none items-center gap-3">
      <nav aria-label="Path" className="-ml-1.5 flex min-w-0 flex-1 items-center">
        {steps.map((step, at) => (
          <span key={step.path} className={`flex items-center last:shrink-[0.2] ${step.name === "/" ? "" : "min-w-7"}`}>
            {at > 0 && steps[at - 1]!.name !== "/" && <span className="text-faint">/</span>}
            <button
              type="button"
              title={step.path}
              aria-current={at === steps.length - 1 ? "location" : undefined}
              onClick={() => onGo(step.path)}
              className="h-7 min-w-0 truncate rounded-r2 px-1.5 text-t2 transition-colors duration-120 hover:text-t1 aria-[current]:font-medium aria-[current]:text-t1"
            >
              {step.name}
            </button>
          </span>
        ))}
      </nav>
      {onToggle && (
        <Button small className="min-w-17" aria-pressed={added} onClick={onToggle}>
          {added ? "Linked" : "Link"}
        </Button>
      )}
    </div>
  );
}
