import { Icon } from "../../../kit/Icon";
import { Spinner } from "../../../kit/Signal";
import { useThumbnail } from "../../../state/thumbnails";
import { canRetry, removeFile, retryFile } from "../../../state/draftFiles";
import { draftOf, useDrafts, type Attachment } from "../../../state/drafts";
import { AttachedPicture } from "./AttachedPicture";

/** The files that go with what is written: pictures small, and the rest by their name. */
export function Attachments({ sessionId }: { sessionId: string }) {
  const files = useDrafts((state) => draftOf(state, sessionId).files);
  if (files.length === 0) return null;
  return (
    <ul aria-label="Attached files" className="write-files">
      {files.map((file) => (
        <li key={file.id} title={file.problem ? `${file.name}: ${file.problem}` : file.name} className="write-file" data-picture={file.kind === "image" || undefined} data-failed={file.problem ? "" : undefined}>
          {file.kind === "image" ? (
            <AttachedPicture sessionId={sessionId} file={file} files={files}>
              <Picture sessionId={sessionId} file={file} />
            </AttachedPicture>
          ) : (
            <FileIcon file={file} />
          )}
          {file.kind === "file" && <span className="truncate">{file.name}</span>}
          {file.problem && canRetry(file.id) && (
            <button type="button" className="write-retry" aria-label={`Try again to attach ${file.name}`} title="Try again" onClick={() => retryFile(sessionId, file.id)}>
              <Icon name="restart" size={13} />
            </button>
          )}
          <button type="button" className="write-remove" aria-label={`Remove ${file.name}`} title="Remove" onClick={() => removeFile(sessionId, file.id)}>
            <Icon name="x" size={13} />
          </button>
          {file.path === null && !file.problem && <Progress file={file} />}
        </li>
      ))}
    </ul>
  );
}

function FileIcon({ file }: { file: Attachment }) {
  return <Icon name={file.problem ? "alert" : "file"} size={15} className={file.problem ? "text-bad" : "text-t3"} />;
}

/** Its picture is shown from here while it travels, and after that from where it is. */
export function Picture({ sessionId, file }: { sessionId: string; file: Attachment }) {
  if (file.preview) return <img src={file.preview} alt={file.name} draggable={false} />;
  return file.path ? <There sessionId={sessionId} path={file.path} name={file.name} /> : <FileIcon file={file} />;
}

function There({ sessionId, path, name }: { sessionId: string; path: string; name: string }) {
  const image = useThumbnail(sessionId, path);
  if (image === undefined) return <Spinner />;
  return image ? <img src={image} alt={name} draggable={false} /> : <Icon name="image" size={18} className="text-t3" />;
}

/** Drawn over it, so nothing moves when it is there. */
function Progress({ file }: { file: Attachment }) {
  const part = file.size > 0 ? file.sent / file.size : 0;
  return (
    <span role="progressbar" aria-label={`Attaching ${file.name}`} aria-valuenow={Math.round(part * 100)} className="write-progress">
      <i style={{ scale: `${part} 1` }} />
    </span>
  );
}
