import { lazy, Suspense, useState } from "react";
import { problemOf, problemText } from "../lib/fileProblem";
import { viewOf, type FileSource } from "../lib/fileViews";
import { kindOf } from "../lib/library";
import { Button } from "./Button";
import { Empty } from "./Empty";
import { FileSheet } from "./FileSheet";
import { FileWords } from "./FileWords";
import { FileView } from "./view/FileView";
import { Waiting } from "./Waiting";

const Table = lazy(() => import("./view/Table"));

type FileBodyProps = {
  name: string;
  /** Its words: undefined while they come, and null when they can't be read. */
  words: string | null | undefined;
  /** The address of its picture, for one that is shown here. */
  picture?: string | undefined;
  /** Where what shows it gets it from, for one that is neither words nor a picture. */
  source?: FileSource | null;
  /** It goes on after what was read of it. */
  cut?: boolean;
  /** Opens it with another app, offered when it can't be shown here (state/fileRead.ts). */
  open?: (() => Promise<string>) | null;
  /** Gets a copy of it, offered with that. */
  save?: (() => void) | undefined;
};

/** What a file says, to read in place. */
export function FileBody({ name, words, picture, source, cut = false, open, save }: FileBodyProps) {
  const kind = kindOf(name);
  const shows = kind !== "other";
  if (picture) return <img src={picture} alt="" draggable={false} className="mt-6 w-full max-w-[800px] rounded-r3" />;
  if (source) return <Viewed key={name} name={name} source={source} open={open} save={save} />;
  if (!shows || words === null)
    return (
      <Empty of="page" lead={<FileSheet name={name} words={null} />} title={shows ? "This file could not be read" : "This file can’t be shown here"}>
        {!shows && <Ways open={open} save={save} />}
      </Empty>
    );
  if (words === undefined) return <Waiting />;
  if (kind === "table")
    return (
      <div className="mt-6">
        <Suspense fallback={<Waiting />}>
          <Table key={words} name={name} words={words} />
        </Suspense>
        {cut && <Cut />}
      </div>
    );
  return (
    <div className="mt-6 max-w-[800px] leading-6 text-t1 select-text">
      <FileWords name={name} words={words} />
      {cut && <Cut />}
    </div>
  );
}

const Cut = () => <p className="pt-5 text-label text-t3">Only its beginning is shown</p>;

/** What takes the place it is given has one here too. */
const PLACE = { sound: "", film: "max-h-[70vh]", pdf: "", word: "", slides: "", book: "h-[70vh] overflow-hidden rounded-r3 border border-line" };

function Viewed({ name, source, open, save }: { name: string; source: FileSource; open: FileBodyProps["open"]; save: FileBodyProps["save"] }) {
  const [failed, setFailed] = useState<{ source: FileSource; failure: unknown } | null>(null);
  if (failed?.source === source)
    return (
      <Empty of="page" lead={<FileSheet name={name} words={null} />} title={problemText(problemOf(failed.failure))}>
        <Ways open={open} save={save} />
      </Empty>
    );
  return (
    <div className={`mt-6 flex flex-col ${PLACE[viewOf(name)!]}`}>
      <FileView name={name} source={source} onFail={(failure) => setFailed({ source, failure })} />
    </div>
  );
}

/** What there is to do with one that is not shown here. */
function Ways({ open, save }: { open: FileBodyProps["open"]; save: FileBodyProps["save"] }) {
  const [problem, setProblem] = useState<string | null>(null);
  if (!open && !save) return null;
  return (
    <>
      <span className="flex flex-wrap justify-center gap-2">
        {save && (
          <Button icon="download" onClick={save}>
            Download
          </Button>
        )}
        {open && <Button onClick={() => void open().then((said) => setProblem(said || null))}>Open with another app</Button>}
      </span>
      {problem && (
        <p role="alert" className="pt-2 text-label text-bad">
          {problem}
        </p>
      )}
    </>
  );
}
