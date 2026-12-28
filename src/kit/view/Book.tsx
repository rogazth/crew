import { Tabs } from "@base-ui/react/tabs";
import { useState } from "react";
import { bookSource } from "../../lib/book";
import type { BookRead } from "../../lib/book.worker";
import { NotRead } from "../../lib/fileProblem";
import { checkOffice } from "../../lib/officeZip";
import { ReadSheet } from "../sheet/ReadSheet";
import { Waiting } from "../Waiting";
import { useMade, type ViewProps } from "./useBytes";

/** An Excel or OpenDocument file, a sheet at a time, only to read. */
export default function Book({ name, source, onFail }: ViewProps) {
  const [at, setAt] = useState(0);
  const sheets = useMade(source, onFail, async (bytes, signal) => {
    const buffer = await bytes.arrayBuffer();
    checkOffice(buffer);
    const read = await readAway(buffer, signal);
    if (read.length === 0) throw new NotRead("damaged");
    return read.map((sheet) => ({ ...sheet, source: bookSource(sheet) }));
  });
  if (!sheets) return <Waiting />;
  const now = Math.min(at, sheets.length - 1);
  return (
    <Tabs.Root value={now} onValueChange={(next) => setAt(next as number)} className="flex min-h-0 w-full flex-1 flex-col">
      {sheets.map((sheet, index) => (
        <Tabs.Panel key={index} value={index} className="flex min-h-0 flex-1 flex-col outline-none data-hidden:hidden">
          <ReadSheet label={sheets.length > 1 ? `${name}, ${sheet.name}` : name} source={sheet.source} widths={sheet.widths} />
        </Tabs.Panel>
      ))}
      <Tabs.List aria-label="Sheets" className="flex h-10 flex-none items-center gap-1 overflow-x-auto border-t border-line px-2.5 [scrollbar-width:none]">
        {sheets.map((sheet, index) => (
          <Tabs.Tab key={index} value={index} className="h-7 flex-none rounded-r2 px-3 text-label font-medium whitespace-nowrap text-t2 outline-none hover:text-t1 focus-visible:shadow-[var(--focusring)] data-active:bg-box data-active:text-t1">
            {sheet.name}
          </Tabs.Tab>
        ))}
      </Tabs.List>
    </Tabs.Root>
  );
}

/** Its reader takes as long as the file is large, so it is not in the window's thread. */
function readAway(bytes: ArrayBuffer, signal: AbortSignal) {
  return new Promise<Extract<BookRead, { sheets: unknown }>["sheets"]>((done, failed) => {
    const worker = new Worker(new URL("../../lib/book.worker.ts", import.meta.url), { type: "module" });
    const end = () => {
      worker.terminate();
      signal.removeEventListener("abort", end);
    };
    signal.addEventListener("abort", end);
    worker.onmessage = ({ data }: MessageEvent<BookRead>) => {
      end();
      if ("sheets" in data) done(data.sheets);
      else failed(data.failed === "large" ? new Error("Too large to show") : new NotRead("damaged"));
    };
    worker.onerror = (event) => {
      end();
      failed(new NotRead("damaged", event));
    };
    worker.postMessage(bytes, [bytes]);
  });
}
