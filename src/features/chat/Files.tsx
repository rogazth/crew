import { Icon } from "../../kit/Icon";
import type { AttachedFile } from "../../lib/blocks";
import { envOfSession } from "../../lib/client/registry";
import { isPicture } from "../../state/thumbnails";
import { attachedPicture } from "../../state/viewer";
import { openBeside } from "./openBeside";
import { PictureTile } from "./PictureTile";

/** What came with a message: pictures small, and other files by their name. */
export function Files({ sessionId, blockId, files }: { sessionId: string; blockId: string; files: readonly AttachedFile[] }) {
  const env = envOfSession(sessionId);
  return (
    <div className="talk-files">
      {files.map((file) =>
        isPicture(file) ? (
          <PictureTile key={file.path} sessionId={sessionId} picture={attachedPicture(blockId, file, env)}>
            <Chip sessionId={sessionId} file={file} />
          </PictureTile>
        ) : (
          <Chip key={file.path} sessionId={sessionId} file={file} />
        ),
      )}
    </div>
  );
}

/** One of the machine opens beside. */
function Chip({ sessionId, file }: { sessionId: string; file: AttachedFile }) {
  return (
    <button type="button" title={file.path} onClick={() => openBeside(sessionId, file.path)} className="flex h-8 max-w-full items-center gap-2 rounded-r2 bg-card px-2.5 text-body text-t1 shadow-lift">
      <Icon name={isPicture(file) ? "image" : "file"} size={15} className="text-t3" />
      <span className="truncate">{file.name}</span>
    </button>
  );
}
