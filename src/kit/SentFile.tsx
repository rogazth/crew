import type { ReactNode } from "react";
import { formatBytes } from "../lib/browser/downloads";
import { toneOf } from "../lib/librarySheet";
import { CutName } from "./CutName";
import { FileSheet } from "./FileSheet";

const KINDS: Record<ReturnType<typeof toneOf>, string> = { pdf: "PDF", sheet: "Spreadsheet", doc: "Document", slides: "Slides", code: "Code", pack: "Archive", sound: "Audio", film: "Video", picture: "Picture", other: "File" };

type SentFileProps = {
  name: string;
  /** Its size, when that is known. Else its kind is said. */
  size?: number | undefined;
  /** What there is to say instead: it is gone, or why it did not go. */
  says?: string | null | undefined;
  look?: "gone" | "failed" | undefined;
  title?: string;
  /** Pressed, it opens. One on its way has nowhere to. */
  onOpen?: (() => void) | undefined;
  /** What it wears to be carried elsewhere. */
  carry?: Readonly<Record<`data-${string}`, string>>;
  /** What can be done with it, at its end. */
  children?: ReactNode;
};

/** A file that goes with a message, or that came with one: its sheet, its name and how large it is. All are as wide, so several make a tidy row. */
export function SentFile({ name, size, says, look, title, onOpen, carry, children }: SentFileProps) {
  const line = says ?? (size ? formatBytes(size) : KINDS[toneOf(name)]);
  const inside = (
    <>
      <span className={`flex-none transition-opacity duration-120 ${look ? "opacity-40" : ""}`}>
        <FileSheet name={name} small />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={`flex min-w-0 font-medium ${look === "gone" ? "text-t3" : "text-t1"}`}>
          <CutName name={name} />
        </span>
        <span className={`truncate text-small ${look === "failed" ? "text-bad" : "text-t3"}`}>{line}</span>
      </span>
    </>
  );
  const box = "flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-[10px] pl-3 text-left";
  return (
    <span className="relative flex h-12 w-54 max-w-full flex-none items-center overflow-hidden rounded-[10px] bg-card shadow-lift has-[>button:focus-visible]:shadow-(--focusring)">
      {onOpen ? (
        <button type="button" {...carry} title={title} aria-label={`Open ${name}${says ? `, ${says.toLowerCase()}` : ""}`} className={`${box} pr-3 transition-colors duration-120 hover:bg-lit focus-visible:shadow-none!`} onClick={onOpen}>
          {inside}
        </button>
      ) : (
        <span title={title} className={`${box} pr-2`}>
          {inside}
        </span>
      )}
      {children && <span className="flex flex-none items-center gap-0.5 pr-2">{children}</span>}
    </span>
  );
}
