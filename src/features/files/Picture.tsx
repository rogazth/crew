import { useEffect, useState } from "react";
import { Waiting } from "../../kit/Waiting";
import { fileKey, type FilePlace } from "../../lib/filePlace";
import { problemOf, type FileProblem } from "../../lib/fileProblem";
import { fileOf } from "../../lib/paths";
import { pictureType } from "../../lib/pictures";
import { svgSize } from "../../lib/smallPicture";
import { readFile } from "../../lib/readFile";
import { onDiskNews } from "../../state/diskNews";
import { viewPicture } from "../../state/viewer";
import { Problem } from "./Problem";
import type { TabSide } from "../../state/tabs";

/** A picture, whole, in the middle of its page. Pressed, it opens in the viewer. */
export function Picture({ workspaceId, side, file: { envId, path } }: { workspaceId: string; side: TabSide; file: FilePlace }) {
  const [shown, setShown] = useState<{ url: string; width: number | undefined } | null>(null);
  const url = shown?.url;
  const [problem, setProblem] = useState<FileProblem | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => onDiskNews(envId, () => setTurn((held) => held + 1)), [envId]);
  useEffect(() => {
    const stop = new AbortController();
    readFile(path, envId, { type: pictureType(path)!, signal: stop.signal, urgent: true }).then(
      async (bytes) => {
        // A drawing that does not say how large it is has no size of its own.
        const width = bytes.type === "image/svg+xml" ? svgSize(await bytes.text()).width : undefined;
        if (stop.signal.aborted) return;
        setProblem(null);
        setShown({ url: URL.createObjectURL(bytes), width });
      },
      (failure: unknown) => stop.signal.aborted || setProblem(problemOf(failure)),
    );
    return () => stop.abort();
  }, [envId, path, turn]);
  // The one before stays until the next is here.
  useEffect(() => (url ? () => URL.revokeObjectURL(url) : undefined), [url]);
  if (problem) return <Problem workspaceId={workspaceId} side={side} file={{ envId, path }} problem={problem} onAgain={() => setTurn(turn + 1)} />;
  if (!url) return <Waiting />;
  const picture = { id: fileKey({ envId, path }), name: fileOf(path), file: fileOf(path), source: { env: envId, path } };
  return (
    <div className="grid min-h-0 flex-1 place-items-center overflow-hidden p-5 pb-[6vh]">
      <button type="button" aria-label={`Open ${picture.name}`} data-picture={picture.id} onClick={(event) => viewPicture({ picture, from: event.currentTarget, beside: [picture] })} className="grid max-h-full min-h-0 max-w-full min-w-0 rounded-r2">
        <img src={url} width={shown?.width} alt="" draggable={false} onError={() => setProblem({ is: "binary" })} className="max-h-full max-w-full rounded-r2 object-contain shadow-[0_0_0_0.5px_var(--imgline)]" />
      </button>
    </div>
  );
}
