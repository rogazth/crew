import { useEffect, useRef } from "react";
import { Card, CardRow } from "../../../kit/Card";
import { IconButton } from "../../../kit/IconButton";
import { passFocus } from "../../../kit/passFocus";

export type FolderLine = {
  id: string;
  /** It comes from GitHub; anything else is a folder. */
  github: boolean;
  name: string;
  /** Where it is, whole. */
  place: string;
  /** Said under its name: what tells it from another, or how it is. */
  fact: string | null;
};

/** The folders and repositories a workspace works with, each with the way out of it. */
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
      {folders.map(({ id, github, name, place, fact }) => (
        <CardRow key={id} role="listitem" className="scroll-my-4" lead={github ? "github" : "folder"} name={name} title={place} fact={fact}>
          <IconButton
            icon="x"
            label={`Remove ${name}`}
            tip="Remove"
            className="-mr-1"
            disabled={disabled}
            onClick={(event) => {
              passFocus(event.currentTarget);
              onRemove(id);
            }}
          />
        </CardRow>
      ))}
    </Card>
  );
}
