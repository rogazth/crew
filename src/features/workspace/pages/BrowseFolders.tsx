import { useEffect } from "react";
import { Button } from "../../../kit/Button";
import { Note } from "../../../kit/Note";
import { PickList } from "../../../kit/PickList";
import { aim, foldersIn, parentOf, stepsTo } from "../../../lib/folders";
import { homeOn } from "../../../state/machines";
import { goTo, openFolders, typeInFolders, useBrowse } from "./browse";
import type { AddFromProps } from "./FromGithub";

/** The folders of a machine that is not this computer, whose own window shows only its own. A repository goes in the workspace; any other
 *  folder opens, and Add puts in the one it is in. */
export function BrowseFolders({ envId, has, onToggle, onLook }: AddFromProps) {
  const { folder, query, listing, failure } = useBrowse();
  useEffect(() => void openFolders(envId), [envId]);

  const { find } = aim(folder, query);
  const go = (path: string) => {
    onLook();
    goTo(path);
  };
  const entries = foldersIn(listing?.entries ?? [], find);
  const here = listing?.path ?? folder;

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
      choices={entries.map((entry) => ({ id: entry.path, name: entry.name, on: has({ path: entry.path }), icon: "folder" as const, opens: !entry.repo }))}
      onPick={(path) => (entries.find((entry) => entry.path === path)?.repo ? onToggle({ path }) : go(path))}
      onOpen={go}
      onLeave={() => go(parentOf(here))}
      head={(listing || !query) && <Path path={here} home={homeOn(envId)} added={has({ path: here })} onToggle={() => onToggle({ path: here })} onGo={go} />}
    >
      {failure && <Note>{failure}</Note>}
      {listing && entries.length === 0 && <Note>{find ? `No folder called “${find}” here` : "No folders in here"}</Note>}
    </PickList>
  );
}

/** Where it is: each folder on the way takes back to it. A long way keeps its start and its end. */
function Path({ path, home, added, onToggle, onGo }: { path: string; home: string | null; added: boolean; onToggle: () => void; onGo: (path: string) => void }) {
  const way = stepsTo(path, home);
  const steps = way.length > 4 ? [way[0]!, { name: "…", path: way.at(-3)!.path }, ...way.slice(-2)] : way;
  // Crew keeps its own folders in the home, so neither it nor what holds it can be in a workspace.
  const whole = way.length === 1 || home?.startsWith(`${path}/`);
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
      {!whole && (
        <Button small className="min-w-17" aria-pressed={added} onClick={onToggle}>
          {added ? "Added" : "Add"}
        </Button>
      )}
    </div>
  );
}
