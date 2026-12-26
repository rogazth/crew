import { useEffect, useState } from "react";
import { IconButton } from "../../kit/IconButton";
import { filesHost } from "../../lib/host";
import type { Full } from "../../state/fullPictures";
import { isHere } from "../../state/machines";
import type { Shown } from "../../state/viewer";
import { copyPicture, savePicture } from "./keep";

type PictureActionsProps = { picture: Shown; full: Full | null; onProblem: (problem: string | null) => void };

/** What is done with a picture. Only one that is on this computer can be opened with another of its apps. */
export function PictureActions({ picture, full, onProblem }: PictureActionsProps) {
  const [copied, setCopied] = useState(false);
  const [here, setHere] = useState(false);
  const source = "source" in picture ? picture.source : null;
  const env = source?.env;
  useEffect(() => {
    let left = false;
    if (env !== undefined && filesHost()) void isHere(env).then((is) => left || setHere(is));
    return () => void (left = true);
  }, [env]);

  const copy = async () => {
    if (!full) return;
    onProblem(null);
    try {
      await copyPicture(full);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      onProblem("The picture could not be copied.");
    }
  };
  const openOut = async (path: string) => onProblem((await filesHost()!.openExternal(path)) || null);
  return (
    <>
      <IconButton icon={copied ? "check" : "copy"} label={copied ? "Copied" : "Copy"} disabled={!full} onClick={() => void copy()} />
      <IconButton icon="download" label="Save" disabled={!full} onClick={() => full && savePicture(full, picture.file)} />
      {here && source && <IconButton icon="external" label="Open with another app" onClick={() => void openOut(source.path)} />}
    </>
  );
}
