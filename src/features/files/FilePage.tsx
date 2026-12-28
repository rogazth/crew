import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Button } from "../../kit/Button";
import { onScreen } from "../../kit/onScreen";
import { PageHead } from "../../kit/Page";
import { Segmented } from "../../kit/Segmented";
import { useMedia } from "../../kit/useMedia";
import { Waiting } from "../../kit/Waiting";
import { fileKey, type FilePlace } from "../../lib/filePlace";
import { viewOf } from "../../lib/fileViews";
import { PHONE } from "../../lib/media";
import { fileOf } from "../../lib/paths";
import { onDiskNews } from "../../state/diskNews";
import { controlFile, type FileControls } from "../../state/fileControls";
import { isUnsaved, useFileEdits } from "../../state/fileEdits";
import { useFileTabs } from "../../state/fileTabs";
import { useTabs, type TabSide } from "../../state/tabs";
import { docOf, shownOf, useShown, type Doc } from "./doc";
import { Editor } from "./Editor";
import { openFind, openLine } from "./finding";
import { readsAs, setMode, useModes, type Mode } from "./modes";
import { More } from "./More";
import { Picture } from "./Picture";
import { Problem } from "./Problem";
import { Reading } from "./Reading";
import { Says } from "./Says";
import { Steps } from "./Steps";
import { Viewed } from "./Viewed";
import "./files.css";

const SheetPage = lazy(() => import("./SheetPage"));

type FilePageProps = { workspaceId: string; side: TabSide; file: FilePlace };

/** A file, to read and to write in, on either side. */
export default function FilePage(props: FilePageProps) {
  const name = fileOf(props.file.path);
  // The text of an SVG is written in by whoever knows it: it is a picture first.
  const as = readsAs(name);
  const [drawn, setDrawn] = useState(() => as === "picture" && !isUnsaved(fileKey(props.file)));
  if (viewOf(name))
    return (
      <Frame {...props} controls={null} end={null}>
        <Viewed {...props} />
      </Frame>
    );
  if (!drawn) return <Written {...props} as={as === "picture" ? null : as} {...(as === "picture" && { onRead: () => setDrawn(true) })} />;
  return (
    <Frame {...props} controls={null} end={/\.svg$/i.test(name) && <Modes mode="read" onChange={() => setDrawn(false)} />}>
      <Picture {...props} />
      {/* What is written in its text may be asked about here too. */}
      {as === "picture" && <Says {...props} doc={docOf(props.file)} />}
    </Frame>
  );
}

function Frame({ workspaceId, side, file, controls, end, children }: FilePageProps & { controls: FileControls | null; end: React.ReactNode; children: React.ReactNode }) {
  const more = <More workspaceId={workspaceId} side={side} tab={`file:${file.envId}:${file.path}`} file={file} controls={controls} />;
  return (
    <div role="region" aria-label={fileOf(file.path)} className="@container relative flex min-h-0 flex-1 flex-col">
      {useMedia(PHONE) ? (
        <div className="px-4 pt-(--page-top) pb-3">
          <PageHead title={fileOf(file.path)}>
            {end}
            {more}
          </PageHead>
        </div>
      ) : (
        <header className="flex h-11 flex-none items-center gap-1 pr-2.5 pl-4">
          <Steps workspaceId={workspaceId} side={side} file={file} />
          {more}
          <span className="ml-auto flex flex-none items-center gap-2 pl-2">{end}</span>
        </header>
      )}
      {children}
    </div>
  );
}

const MODES = [
  { id: "read", label: "Read" },
  { id: "edit", label: "Edit" },
] as const;
const Modes = ({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) => <Segmented label="How it is shown" options={MODES} value={mode} onChange={onChange} />;

/** Whether the keys come to what opens: not while they go along the strip, nor on a side the person is not on. */
function comes(side: TabSide): boolean {
  const at = document.activeElement;
  return useTabs.getState().side === side && !at?.matches("[role=tab]:focus-visible") && !at?.closest("[role=tree], [role=dialog]") && !at?.matches("input, textarea");
}

function Written({ workspaceId, side, file, as, onRead }: FilePageProps & { as: "page" | "table" | null; onRead?: () => void }) {
  const [doc] = useState<Doc>(() => docOf(file));
  const { key } = doc;
  const page = useRef<HTMLDivElement>(null);
  const [arrives] = useState(() => comes(side));
  const chosen = useModes((modes) => modes[key]);
  // A line that is asked for is one of its text.
  const aimed = useFileTabs((state) => key in state.aims);
  const [starts] = useState<Mode>(() => (isUnsaved(key) ? "edit" : "read"));
  // A sheet is written in as it is read.
  const mode = as !== "page" || aimed ? "edit" : (chosen ?? starts);

  const { envId } = file;
  useEffect(
    () =>
      onScreen(page.current!, () => {
        doc.look();
        return onDiskNews(envId, () => doc.look());
      }),
    [doc, envId],
  );

  const stage = useShown((state) => shownOf(state, key).stage);
  const busy = useShown((state) => shownOf(state, key).busy);
  const unsaved = useFileEdits((state) => state.unsaved[key] === true);
  const text = stage === null;
  const controls: FileControls = {
    save: () => doc.save(),
    // They are of its text.
    find: () => inText(() => openFind(doc)),
    replace: () => inText(() => openFind(doc, true)),
    goToLine: () => inText(() => openLine(doc)),
  };
  const inText = (act: () => void) => {
    if (mode === "edit") return act();
    setMode(key, "edit");
    requestAnimationFrame(act);
  };
  useEffect(() => controlFile(`file:${key}`, controls));

  const read = as === "page" || onRead !== undefined;
  return (
    <Frame
      workspaceId={workspaceId}
      side={side}
      file={file}
      controls={text ? controls : null}
      end={
        <>
          {text && unsaved && (
            <Button small look="main" busy={busy} onClick={() => doc.save()}>
              Save
            </Button>
          )}
          {text && read && <Modes mode={onRead ? "edit" : mode} onChange={(next) => (onRead ? onRead() : setMode(key, next))} />}
        </>
      }
    >
      <div ref={page} className="relative flex min-h-0 flex-1 flex-col">
        {stage === "reading" ? (
          <Waiting />
        ) : stage ? (
          <Problem workspaceId={workspaceId} side={side} file={file} problem={stage} onAgain={() => doc.look()} onPutBack={doc.has ? () => doc.putBack() : undefined} />
        ) : as === "table" ? (
          <Suspense fallback={<Waiting />}>
            <SheetPage doc={doc} name={fileOf(file.path)} comes={arrives} />
          </Suspense>
        ) : mode === "edit" ? (
          <Editor doc={doc} comes={arrives} />
        ) : (
          <Reading workspaceId={workspaceId} side={side} doc={doc} name={fileOf(file.path)} file={file} />
        )}
        <Says workspaceId={workspaceId} side={side} doc={doc} />
      </div>
    </Frame>
  );
}
