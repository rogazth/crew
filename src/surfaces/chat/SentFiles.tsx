import { useState } from "react";
import { useImage } from "../../hooks/useImage";
import { isImage } from "../../lib/attachments";
import type { AttachedFile } from "../../lib/blocks";
import { titleOf } from "../../lib/goneFile";
import { FileCard, GoneImage, Lightbox } from "./Attachments";
import { useChatEnv } from "./context";
import { FilePreview } from "./FilePreview";

/**
 * What an agent sent the user with `send_message`'s `files`, under its words.
 * To the reader an image sent is the same as one the agent wrote in its
 * reply, so it is drawn as that one is: the same box (`.crew-md-image`), in a
 * row, opening the viewer on every image the message sent. Any other file is
 * a card in the row under them, opening the file viewer.
 */
export function SentFiles({ files }: { files: AttachedFile[] }) {
  const images = files.filter(isImage);
  const others = files.filter((file) => !isImage(file));
  const [open, setOpen] = useState<number | null>(null);
  const [previewing, setPreviewing] = useState<AttachedFile | null>(null);
  return (
    <div className="flex flex-col items-start gap-2">
      {images.length > 0 && (
        <div className="max-w-full">
          {images.map((file, index) => (
            <SentImage key={file.path} file={file} onOpen={() => setOpen(index)} />
          ))}
        </div>
      )}
      {others.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {others.map((file) => (
            <FileCard key={file.path} file={file} onOpen={() => setPreviewing(file)} />
          ))}
        </div>
      )}
      {open !== null && (
        <Lightbox images={images} index={Math.min(open, images.length - 1)} onIndex={setOpen} onClose={() => setOpen(null)} />
      )}
      {previewing && <FilePreview file={previewing} onClose={() => setPreviewing(null)} />}
    </div>
  );
}

function SentImage({ file, onOpen }: { file: AttachedFile; onOpen: () => void }) {
  const { src, gone } = useImage(file.path, useChatEnv());
  return (
    <button type="button" title={titleOf(file, gone)} aria-label={`Open ${titleOf(file, gone)}`} data-file-chip className="crew-md-image" onClick={onOpen}>
      {src ? <img src={src} alt={file.name} draggable={false} /> : gone ? <GoneImage path={file.path} /> : null}
    </button>
  );
}
