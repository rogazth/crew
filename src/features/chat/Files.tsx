import { useEffect, useState } from "react";
import { SentFile } from "../../kit/SentFile";
import { useNear } from "../../kit/useNear";
import type { AttachedFile } from "../../lib/blocks";
import { envOfSession } from "../../lib/client/registry";
import { carries } from "../../state/carry";
import { isFile, isFileKnown } from "../../state/fileProbe";
import { isPicture } from "../../state/thumbnails";
import { attachedPicture } from "../../state/viewer";
import { openBeside } from "./openBeside";
import { PictureTile } from "./PictureTile";

/** What came with a message, whoever sent it: pictures small, and under them the other files, each as its sheet. */
export function Files({ sessionId, blockId, files }: { sessionId: string; blockId: string; files: readonly AttachedFile[] }) {
  const env = envOfSession(sessionId);
  const pictures = files.filter(isPicture);
  const others = files.filter((file) => !isPicture(file));
  return (
    <>
      {pictures.length > 0 && (
        <div className="talk-files">
          {pictures.map((file) => (
            <PictureTile key={file.path} sessionId={sessionId} picture={attachedPicture(blockId, file, env)}>
              <Card sessionId={sessionId} file={file} />
            </PictureTile>
          ))}
        </div>
      )}
      {others.length > 0 && (
        <div className="talk-files">
          {others.map((file) => (
            <Card key={file.path} sessionId={sessionId} file={file} />
          ))}
        </div>
      )}
    </>
  );
}

/** One of the chat's machine: it opens beside. One that expired, or was deleted, says so. */
function Card({ sessionId, file: { name, path, size } }: { sessionId: string; file: AttachedFile }) {
  const [near, ref] = useNear();
  const [gone, setGone] = useState(false);
  const env = envOfSession(sessionId);
  useEffect(() => {
    if (!near) return;
    let left = false;
    // A machine that does not answer has not said that it is not there.
    void isFile(env, path).then((there) => left || setGone(!there && isFileKnown(env, path) === false));
    return () => {
      left = true;
    };
  }, [near, env, path]);
  return (
    <span ref={ref} className="max-w-full">
      <SentFile name={name} size={size} title={path} {...(gone && { look: "gone", says: "No longer there" })} carry={carries({ envId: env, path, name, size: size ?? null, folder: false })} onOpen={() => openBeside(sessionId, path)} />
    </span>
  );
}
