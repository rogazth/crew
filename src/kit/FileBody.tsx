import { useState } from "react";
import { kindOf } from "../lib/library";
import { Button } from "./Button";
import { Empty } from "./Empty";
import { FileWords } from "./FileWords";
import { Icon } from "./Icon";
import { Waiting } from "./Waiting";

type FileBodyProps = {
  name: string;
  /** Its words: undefined while they come, and null when they can't be read. */
  words: string | null | undefined;
  /** The address of its picture, for one that is shown here. */
  picture?: string | undefined;
  /** It goes on after what was read of it. */
  cut?: boolean;
  /** Opens it with another app, offered when it can't be shown here (state/fileRead.ts). */
  open?: (() => Promise<string>) | null;
};

/** What a file says, to read in place. */
export function FileBody({ name, words, picture, cut = false, open }: FileBodyProps) {
  const shows = kindOf(name) !== "other";
  if (picture) return <img src={picture} alt="" draggable={false} className="mt-6 w-full rounded-r3" />;
  if (!shows || words === null)
    return (
      <Empty lead={<Icon name="file" size={20} />} title={shows ? "This file could not be read" : "This file can’t be shown here"}>
        {!shows && open && <Another open={open} />}
      </Empty>
    );
  if (words === undefined) return <Waiting />;
  return (
    <div className="mt-6 leading-6 text-t1 select-text">
      <FileWords name={name} words={words} />
      {cut && <p className="pt-5 text-label text-t3">Only its beginning is shown</p>}
    </div>
  );
}

function Another({ open }: { open: () => Promise<string> }) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <>
      <Button className="mt-3" onClick={() => void open().then((said) => setProblem(said || null))}>
        Open with another app
      </Button>
      {problem && (
        <p role="alert" className="pt-2 text-label text-bad">
          {problem}
        </p>
      )}
    </>
  );
}
