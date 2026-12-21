import { Suspense, type ReactNode } from "react";
import { BookOpenIcon, ListIcon, PencilIcon } from "lucide-react";
import { Button } from "../chrome/kit";
import { useCommands } from "../hooks/useCommand";
import { useNoteMode, type NoteMode } from "../hooks/useNoteMode";
import { useOutlinePref } from "../hooks/useOutlinePref";
import { useTextFile } from "../hooks/useTextFile";
import { commandKeys } from "../lib/commands";
import { TOKENIZE_MAX_LENGTH } from "../lib/highlighting";
import type { ProjectFile } from "../lib/types";
import * as editors from "./editor/load";
import { FileNotice } from "./FileNotice";
import { fileKey } from "../lib/fileKey";

type Props = {
  path: string;
  relative: string;
  /** The machine of the workspace the tab is in. */
  envId: string;
  /** The workspace index, which `[[wikilinks]]` resolve against. */
  files: ProjectFile[];
  onOpenPath: (path: string) => void;
  /** Sits at the header's right end: a page file's button to render it. */
  actions?: ReactNode;
};

const { Component: CodeEditor } = editors.CodeEditor;
const { Component: MarkdownEditor } = editors.MarkdownEditor;

const MARKDOWN = /\.(?:md|markdown)$/i;

/** A note's switch between reading and editing: it names the mode it turns to. */
function ModeButton({ mode, onToggle }: { mode: NoteMode; onToggle: () => void }) {
  const next = mode === "read" ? "Edit" : "Read";
  return (
    <button
      type="button"
      aria-label={next}
      title={`${next} (${commandKeys("toggle-reading")})`}
      onClick={onToggle}
      className="-mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-icon hover:bg-hover hover:text-text"
    >
      {mode === "read" ? <PencilIcon className="size-4" /> : <BookOpenIcon className="size-4" />}
    </button>
  );
}

export function FileEditor({ path, relative, envId, files, onOpenPath, actions }: Props) {
  const name = relative.split("/").pop() ?? relative;
  const isMarkdown = MARKDOWN.test(name);
  const { loaded, revision, dirty, conflict, error, setContents, reload, overwrite } = useTextFile(path, envId);
  const [outline, toggleOutline] = useOutlinePref();
  const [mode, toggleMode] = useNoteMode(fileKey(envId, path), loaded === null ? null : loaded === "");
  useCommands(isMarkdown ? { "toggle-outline": toggleOutline, "toggle-reading": toggleMode } : {});

  // The daemon reads text only; anything else says so in Rust's words, which the notice translates.
  if (error) return <FileNotice path={path} relative={relative} envId={envId} error={error} />;
  if (loaded === null) {
    return <p className="p-4 text-text-muted">Loading {name}…</p>;
  }

  const plain = !isMarkdown && loaded.length > TOKENIZE_MAX_LENGTH;

  return (
    <div className="flex h-full flex-col bg-canvas">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-4 text-text-muted">
        <span className="truncate">{relative}</span>
        {dirty && (
          <span className="flex shrink-0 items-center gap-1 text-accent">
            <span className="size-1.5 rounded-full bg-accent" />
            Unsaved
          </span>
        )}
        {plain && (
          <span className="shrink-0 rounded-md bg-sidebar px-1.5 py-0.5 text-[11px]">
            plain text
          </span>
        )}
        <kbd className="ml-auto shrink-0 text-[11px] text-placeholder">
          {commandKeys("save-file")}
        </kbd>
        {isMarkdown && <ModeButton mode={mode} onToggle={toggleMode} />}
        {isMarkdown && (
          <button
            type="button"
            aria-label="Outline"
            title="Outline"
            aria-pressed={outline}
            onClick={toggleOutline}
            className="-mr-2 flex size-7 shrink-0 items-center justify-center rounded-md text-icon hover:bg-hover hover:text-text aria-pressed:text-text"
          >
            <ListIcon className="size-4" />
          </button>
        )}
        {actions}
      </div>

      {/* The disk and the editor both changed: the edits stay, and nothing is
          written until one side is chosen. */}
      {conflict && (
        <div role="alert" className="flex shrink-0 items-center gap-2 border-b border-border bg-sidebar px-4 py-1.5">
          <span className="truncate">Changed on disk</span>
          <Button className="ml-auto" onClick={reload}>
            Reload
          </Button>
          <Button onClick={overwrite}>
            Overwrite
          </Button>
        </div>
      )}

      {/* The editors scroll their own root and need a definite box to size the
          virtual window against — `flex-1` alone leaves it at auto height, which
          kills both scrolling and the virtualiser. */}
      <div data-selectable className="min-h-0 flex-1 overflow-hidden">
        {/* A new revision is the disk's text taken over the editor's: a fresh view. */}
        <Suspense fallback={null}>
          {isMarkdown ? (
            <MarkdownEditor
              key={revision}
              path={path}
              envId={envId}
              loaded={loaded}
              onChange={setContents}
              files={files}
              onOpenPath={onOpenPath}
              outline={outline}
              mode={mode}
            />
          ) : (
            <CodeEditor key={revision} path={path} envId={envId} name={name} loaded={loaded} onChange={setContents} />
          )}
        </Suspense>
      </div>
    </div>
  );
}
