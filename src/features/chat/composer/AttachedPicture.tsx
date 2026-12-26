import type { ReactNode } from "react";
import { envOfSession } from "../../../lib/client/registry";
import type { Attachment } from "../../../state/drafts";
import { viewPicture, type Shown } from "../../../state/viewer";
import "../pictures.css";

/** From here while its bytes are here, and else from the chat's machine. */
function shownOf(sessionId: string, { id, name, kind, bytes, path }: Attachment): Shown[] {
  if (kind !== "image" || (!bytes && !path)) return [];
  return [{ id, name, file: name, ...(bytes ? { bytes } : { source: { env: envOfSession(sessionId), path: path! } }) }];
}

/** A picture that goes with what is written, to look at before it is sent, with the ones beside it. */
export function AttachedPicture({ sessionId, file, files, children }: { sessionId: string; file: Attachment; files: readonly Attachment[]; children: ReactNode }) {
  const look = (from: HTMLElement) => {
    const beside = files.flatMap((one) => shownOf(sessionId, one));
    const picture = beside.find(({ id }) => id === file.id);
    if (picture) viewPicture({ picture, from, beside });
  };
  return (
    <button
      type="button"
      aria-label={`Open ${file.name}`}
      data-picture={file.id}
      className="pic pic-attached"
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => look(event.currentTarget)}
    >
      {children}
    </button>
  );
}
