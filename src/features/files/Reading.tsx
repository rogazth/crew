import { useRef, type ReactNode } from "react";
import { FileWords } from "../../kit/FileWords";
import { FoundLink } from "../../kit/FoundLink";
import { MarkdownFiles } from "../../kit/markdownFiles";
import { MarkdownPictures } from "../../kit/markdownPictures";
import { useLeft } from "../../kit/useLeft";
import { leftKey } from "../../lib/left";
import { folderOf } from "../../lib/paths";
import type { FilePlace } from "../../lib/filePlace";
import { spotsOf, type FileRef } from "../../lib/fileRefs";
import { seekFile } from "../../state/fileProbe";
import { openFile } from "../../state/fileTabs";
import type { TabSide } from "../../state/tabs";
import { homeOn } from "../../state/machines";
import { shownOf, useShown, type Doc } from "./doc";
import { WrittenPicture } from "./WrittenPicture";

/** A page, as it reads. */
export function Reading({ workspaceId, side, doc, name, file }: { workspaceId: string; side: TabSide; doc: Doc; name: string; file: FilePlace }) {
  useShown((state) => shownOf(state, doc.key).turn);
  const box = useRef<HTMLDivElement>(null);
  useLeft(box, leftKey("file", doc.key));
  const words = doc.text();
  const where = { cwd: folderOf(file.path), home: homeOn(file.envId) };
  const link = ({ path, line, column }: FileRef, words: ReactNode) => (
    <FoundLink said={path} look={(take) => seekFile({ envId: file.envId, spots: spotsOf(path, where) }, take)} onOpen={(found) => openFile(workspaceId, { envId: file.envId, path: found, line, column, side })}>
      {words}
    </FoundLink>
  );
  return (
    <div ref={box} tabIndex={0} role="document" aria-label={name} data-fade className="min-h-0 flex-1 overflow-y-auto outline-none">
      <div className="mx-auto max-w-[720px] px-5 pt-3 pb-16 text-head leading-[22px] text-t1 select-text @min-[560px]:px-8">
        <MarkdownFiles value={link}>
          <MarkdownPictures value={(pictures) => pictures.map((picture, at) => <WrittenPicture key={at} {...picture} {...where} envId={file.envId} />)}>
            <FileWords name={name} words={words.replace(/^---\n[\s\S]*?\n---\n/, "")} />
          </MarkdownPictures>
        </MarkdownFiles>
      </div>
    </div>
  );
}
