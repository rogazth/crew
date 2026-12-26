import { useLayoutEffect, useRef, type ReactNode } from "react";
import { FileWords } from "../../kit/FileWords";
import { FoundLink } from "../../kit/FoundLink";
import { MarkdownFiles } from "../../kit/markdownFiles";
import { MarkdownPictures } from "../../kit/markdownPictures";
import { rowsOf } from "../../lib/library";
import { folderOf } from "../../lib/paths";
import type { FilePlace } from "../../lib/filePlace";
import { spotsOf, type FileRef } from "../../lib/fileRefs";
import { seekFile } from "../../state/fileProbe";
import { openFile } from "../../state/fileTabs";
import type { TabSide } from "../../state/tabs";
import { homeOn } from "../../state/machines";
import { shownOf, useShown, type Doc } from "./doc";
import { WrittenPicture } from "./WrittenPicture";

/** How far down each was read, to come back to it there. */
const downs = new Map<string, number>();
/** What the table draws at most (kit/FileWords.tsx). */
const ROWS = 500;

/** A page, or a table, as it reads. */
export function Reading({ workspaceId, side, doc, name, file, table }: { workspaceId: string; side: TabSide; doc: Doc; name: string; file: FilePlace; table: boolean }) {
  useShown((state) => shownOf(state, doc.key).turn);
  const box = useRef<HTMLDivElement>(null);
  const { key } = doc;
  useLayoutEffect(() => {
    const view = box.current!;
    view.scrollTop = downs.get(key) ?? 0;
    const keep = () => void downs.set(key, view.scrollTop);
    view.addEventListener("scroll", keep, { passive: true });
    return () => view.removeEventListener("scroll", keep);
  }, [key]);
  const words = doc.text();
  const where = { cwd: folderOf(file.path), home: homeOn(file.envId) };
  const link = ({ path, line, column }: FileRef, words: ReactNode) => (
    <FoundLink said={path} look={(take) => seekFile({ envId: file.envId, spots: spotsOf(path, where) }, take)} onOpen={(found) => openFile(workspaceId, { envId: file.envId, path: found, line, column, side })}>
      {words}
    </FoundLink>
  );
  return (
    <div ref={box} tabIndex={0} role="document" aria-label={name} data-fade className="min-h-0 flex-1 overflow-y-auto outline-none">
      <div className={`mx-auto px-5 pt-3 pb-16 text-head leading-[22px] text-t1 select-text @min-[560px]:px-8 ${table ? "text-body" : "max-w-[720px]"}`}>
        <MarkdownFiles value={link}>
          <MarkdownPictures value={(pictures) => pictures.map((picture, at) => <WrittenPicture key={at} {...picture} {...where} envId={file.envId} />)}>
            <FileWords name={name} words={table ? words : words.replace(/^---\n[\s\S]*?\n---\n/, "")} />
          </MarkdownPictures>
        </MarkdownFiles>
        {table && rowsOf(words, ROWS + 1).length > ROWS && <p className="pt-5 text-label text-t3">Only its first {ROWS} rows are shown</p>}
      </div>
    </div>
  );
}
