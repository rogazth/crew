import { useEffect, useEffectEvent, useRef, useState } from "react";
import { onScreen } from "../../kit/onScreen";
import { FileView } from "../../kit/view/FileView";
import type { FilePlace } from "../../lib/filePlace";
import { problemOf, type FileProblem } from "../../lib/fileProblem";
import { viewOf } from "../../lib/fileViews";
import { fileOf } from "../../lib/paths";
import { onDiskNews } from "../../state/diskNews";
import { sourceOf } from "../../state/fileSource";
import type { TabSide } from "../../state/tabs";
import { Problem } from "./Problem";

/** A file that is neither text nor a picture. It is read again once it is another. */
export function Viewed({ workspaceId, side, file }: { workspaceId: string; side: TabSide; file: FilePlace }) {
  const { envId, path } = file;
  const name = fileOf(path);
  const box = useRef<HTMLDivElement>(null);
  const [source, setSource] = useState(() => sourceOf(envId, path));
  const [problem, setProblem] = useState<FileProblem | null>(null);
  const again = () => {
    setProblem(null);
    setSource(sourceOf(envId, path, Date.now()));
  };
  const isOther = useEffectEvent(again);
  useEffect(() => {
    let was: string | null | undefined;
    let left = false;
    const look = async () => {
      const is = await sourceOf(envId, path).stamp().catch(() => null);
      if (left || is === was) return;
      // What is gone stays as it was seen, until it is there again.
      if (was !== undefined && is !== null) isOther();
      was = is;
    };
    const stop = onScreen(box.current!, () => {
      void look();
      return onDiskNews(envId, () => void look());
    });
    return () => {
      left = true;
      stop();
    };
  }, [envId, path]);
  const viewer = viewOf(name);
  const fills = viewer === "book" ? "" : viewer === "film" || viewer === "sound" ? "p-4" : "overflow-y-auto p-4";
  return (
    <div ref={box} className={`relative flex min-h-0 flex-1 flex-col ${problem ? "" : fills}`}>
      {problem ? <Problem workspaceId={workspaceId} side={side} file={file} problem={problem} onAgain={again} /> : <FileView name={name} source={source} onFail={(failure) => setProblem(problemOf(failure))} />}
    </div>
  );
}
