import { useRef } from "react";
import { Note } from "../../kit/Note";
import { PreviewMark } from "../../kit/PreviewMark";
import { Segmented } from "../../kit/Segmented";
import { kindOf, shelvesOf, SORTS, sortOf, sortsIn } from "../../lib/library";
import { hasWords } from "../../lib/memory";
import type { LibraryFile } from "../../lib/protocol";
import { beginSaying, giveFiles } from "../../state/botStarts";
import { useChatMachine } from "../../state/chatMachine";
import { changeProfile, goIn, profileOf, useProfiles } from "../../state/profiles";
import { FileCard } from "./FileCard";
import { NothingFound } from "./Memory";
import { Part } from "./Part";
import { Starts } from "../../kit/Starts";
import { SAMPLE_WHY, useThings } from "./things";

type LibraryProps = { workspaceId: string; sessionId: string };

/** How many the profile shows: a line of them, or two where there is little room. */
const SHOWN = 4;

/** The last things it made or was given. */
export function Library({ workspaceId, sessionId }: LibraryProps) {
  const things = useThings(sessionId);
  const off = useChatMachine(sessionId) !== null;
  if (things === null || things === "failed") return <Part name="Library">{things && !off && <Note>Its files could not be read</Note>}</Part>;
  const { files, preview } = things;
  return (
    <Part name="Library" mark={preview && <PreviewMark why={SAMPLE_WHY} />} onAll={files.length > SHOWN ? () => goIn(sessionId, { at: "library" }) : null}>
      {files.length > 0 ? <Shelf sessionId={sessionId} files={files.slice(0, SHOWN)} all={files} /> : !off && <Begin workspaceId={workspaceId} sessionId={sessionId} />}
    </Part>
  );
}

/** All of them, by when they came. */
export function LibraryWhole({ sessionId }: { sessionId: string }) {
  const things = useThings(sessionId);
  const query = useProfiles((state) => profileOf(state, sessionId).query);
  const chosen = useProfiles((state) => profileOf(state, sessionId).sort);
  if (things === null || things === "failed") return things && <Note>Its files could not be read</Note>;
  const sorts = sortsIn(things.files);
  const sort = sorts.includes(chosen) ? chosen : "all";
  const files = things.files.filter(({ name }) => (sort === "all" || sortOf(name) === sort) && hasWords(name, query));
  return (
    <>
      <div className="mt-3 flex min-h-8 flex-wrap items-center gap-3">
        {sorts.length > 0 && <Segmented label="Kind" options={sorts.map((id) => ({ id, label: SORTS[id] }))} value={sort} onChange={(next) => changeProfile(sessionId, { sort: next })} />}
        {things.preview && <PreviewMark why={SAMPLE_WHY} />}
      </div>
      {files.length === 0 && <NothingFound />}
      {shelvesOf(files).map(({ when, files: shelf }) => (
        <section key={when} aria-label={when} className="mt-5 flex flex-col gap-2.5">
          <h2 className="text-label text-t3">{when}</h2>
          <Shelf sessionId={sessionId} files={shelf} all={files} on={when} />
        </section>
      ))}
    </>
  );
}

type ShelfProps = {
  sessionId: string;
  files: readonly LibraryFile[];
  /** What the viewer goes through from any of them. */
  all: readonly LibraryFile[];
  /** When they came, where that is said over them. */
  on?: string;
};

function Shelf({ sessionId, files, all, on }: ShelfProps) {
  const pictures = all.filter(({ name }) => kindOf(name) === "picture");
  return (
    <div role="list" className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-x-3 gap-y-4 @min-[560px]:grid-cols-[repeat(4,minmax(0,1fr))]">
      {files.map((file) => (
        <FileCard key={file.id} sessionId={sessionId} file={file} pictures={pictures} on={on} />
      ))}
    </div>
  );
}

/** Nothing went from one to the other yet: ways to begin, in its chat. */
function Begin({ workspaceId, sessionId }: LibraryProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Starts
        label="Ways to fill it"
        lines={[
          { name: "Give it a file", icon: "plus", go: () => input.current!.click() },
          { name: "Ask for a list", icon: "message", go: () => void beginSaying(workspaceId, sessionId, "Make me a list of ") },
          { name: "Ask for a page", icon: "message", go: () => void beginSaying(workspaceId, sessionId, "Write me a page about ") },
        ]}
      />
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={({ currentTarget }) => {
          void giveFiles(workspaceId, sessionId, [...(currentTarget.files ?? [])]);
          currentTarget.value = "";
        }}
      />
    </>
  );
}
