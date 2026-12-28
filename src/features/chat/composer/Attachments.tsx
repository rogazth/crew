import { FileIcon } from "../../../kit/FileIcon";
import { Icon } from "../../../kit/Icon";
import { SentFile } from "../../../kit/SentFile";
import { Spinner } from "../../../kit/Signal";
import { useMedia } from "../../../kit/useMedia";
import type { Extra } from "../../../lib/extras";
import { PHONE } from "../../../lib/media";
import { useThumbnail } from "../../../state/thumbnails";
import { canRetry, removeFile, retryFile } from "../../../state/draftFiles";
import { draftOf, useDrafts, type Attachment } from "../../../state/drafts";
import { openBeside } from "../openBeside";
import { AttachedPicture } from "./AttachedPicture";
import { Pasted, Quote } from "./Extras";
import type { Hold } from "./field";

const NONE: readonly Extra[] = [];

/** What goes with what is written: what is asked about, pictures small, and the rest by their name. */
export function Attachments({ sessionId, onHold }: { sessionId: string; onHold: Hold }) {
  const files = useDrafts((state) => draftOf(state, sessionId).files);
  const extras = useDrafts((state) => draftOf(state, sessionId).extras ?? NONE);
  if (files.length === 0 && extras.length === 0) return null;
  const pastes = extras.filter(({ kind }) => kind === "paste");
  const lines = [files.filter((file) => file.kind === "image"), files.filter((file) => file.kind !== "image")];
  return (
    <div role="list" aria-label="Attached files" data-fade className="write-files">
      {extras.map((extra) => extra.kind === "quote" && <Quote key={extra.id} extra={extra} extras={extras} onHold={onHold} />)}
      {lines.map(
        (line, at) =>
          (line.length > 0 || (at === 1 && pastes.length > 0)) && (
            <div key={at} role="presentation">
              {line.map((file) => (
                <Attached key={file.id} sessionId={sessionId} file={file} files={files} />
              ))}
              {at === 1 && pastes.map((extra) => <Pasted key={extra.id} extra={extra} extras={extras} onHold={onHold} />)}
            </div>
          ),
      )}
    </div>
  );
}

function Attached({ sessionId, file, files }: { sessionId: string; file: Attachment; files: readonly Attachment[] }) {
  const { id, name, size, problem } = file;
  const phone = useMedia(PHONE);
  const buttons = (
    <>
      {problem && canRetry(id) && (
        <button type="button" className="write-retry" aria-label={`Try again to attach ${name}`} data-tip="Try again" onClick={() => retryFile(sessionId, id)}>
          <Icon name="restart" size={14} />
        </button>
      )}
      <button type="button" className="write-remove" aria-label={`Remove ${name}`} data-tip="Remove" onClick={() => removeFile(sessionId, id)}>
        <Icon name="x" size={14} />
      </button>
    </>
  );
  const going = file.path === null && !problem && <Progress file={file} />;
  // On a phone what went wrong has no tip to be read in: it is said, as any other file says it.
  if (file.kind === "image" && !(phone && problem))
    return (
      <div role="listitem" title={problem ? `${name}: ${problem}` : name} className="write-file" data-picture data-failed={problem ? "" : undefined}>
        <AttachedPicture sessionId={sessionId} file={file} files={files}>
          <Picture sessionId={sessionId} file={file} />
        </AttachedPicture>
        {buttons}
        {going}
      </div>
    );
  return (
    <div role="listitem" className="write-file">
      <SentFile name={name} size={size} title={problem ? `${name}: ${problem}` : name} {...(problem && { look: "failed", says: problem })} onOpen={file.path === null ? undefined : () => openBeside(sessionId, file.path!)}>
        {buttons}
      </SentFile>
      {going}
    </div>
  );
}

function Lead({ file }: { file: Attachment }) {
  return file.problem ? <Icon name="alert" size={16} className="text-bad" /> : <FileIcon name={file.name} />;
}

/** Its picture is shown from here while it travels, and after that from where it is. */
export function Picture({ sessionId, file }: { sessionId: string; file: Attachment }) {
  if (file.preview) return <img src={file.preview} alt={file.name} draggable={false} />;
  return file.path ? <There sessionId={sessionId} path={file.path} name={file.name} /> : <Lead file={file} />;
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
