import { useEffect, useRef } from "react";
import { Card } from "../../../kit/Card";
import { FolderArt } from "../../../kit/FolderArt";
import { IconButton } from "../../../kit/IconButton";
import { passFocus } from "../../../kit/passFocus";
import type { Mark } from "../../../lib/newWorkspace";
import { GitMark } from "../git/GitMark";
import { CutPath } from "./CutPath";

export type FolderLine = {
  id: string;
  /** Whose git it comes from; null is a folder. */
  git: Mark | null;
  name: string;
  /** Where it is, whole. */
  place: string;
};

/** The folders and repositories a workspace will work with, each with the way out of it. */
export function FolderList({ folders, disabled, onRemove }: { folders: readonly FolderLine[]; disabled: boolean; onRemove: (id: string) => void }) {
  // What was just added is at the end.
  const list = useRef<HTMLDivElement>(null);
  const listed = useRef(folders.length);
  useEffect(() => {
    if (folders.length > listed.current) list.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
    listed.current = folders.length;
  }, [folders.length]);
  return (
    <Card ref={list} role="list" aria-label="Folders and repositories">
      {folders.map(({ id, git, name, place }) => (
        <div key={id} role="listitem" title={place} className="group/row flex h-12 min-w-0 scroll-my-4 items-center gap-3 px-2 transition-opacity duration-200 ease-out starting:opacity-0">
          <span className="grid w-6 flex-none items-center text-t1">{git ? <GitMark of={git} size={20} /> : <FolderArt size={24} />}</span>
          <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch shadow-[0_-1px_var(--line)] group-first/row:shadow-none">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium text-t1">{name}</span>
              <span className="min-w-0 truncate text-small text-t3">{git ? place : <CutPath of={place} />}</span>
            </span>
            <IconButton
              icon="x"
              className="-mr-[8.8px] in-data-phone:-mr-[12.8px]"
              label={`Remove ${name}`}
              tip="Remove"
              disabled={disabled}
              onClick={(event) => {
                passFocus(event.currentTarget);
                onRemove(id);
              }}
            />
          </span>
        </div>
      ))}
    </Card>
  );
}
