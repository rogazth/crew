import { getDocument, PDFWorker, type PDFDocumentProxy } from "pdfjs-dist";
import { NotRead } from "../../lib/fileProblem";

/** What a file may ask for that is not in it: how some alphabets are written, and the letters every reader has. The window may not fetch, so they come as code. */
const LETTERS = import.meta.glob<string>(["/node_modules/pdfjs-dist/cmaps/*.bcmap", "/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}"], { query: "?url&inline", import: "default" });
const byName = new Map(Object.entries(LETTERS).map(([path, load]) => [path.slice(path.lastIndexOf("/") + 1), load]));

class Beside {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const load = byName.get(filename);
    if (!load) throw new Error(`Not here: ${filename}`);
    const data = await load();
    return Uint8Array.from(atob(data.slice(data.indexOf(",") + 1)), (letter) => letter.charCodeAt(0));
  }
}

/** Larger than this a picture is left out: one of a few bytes can say it is as large as it wants. */
const PIXELS = 100_000_000;

export type OpenPdf = { doc: PDFDocumentProxy; end: () => void };

export async function openPdf(bytes: Blob, signal: AbortSignal): Promise<OpenPdf> {
  const data = new Uint8Array(await bytes.arrayBuffer());
  const port = new Worker(new URL("./pdf.worker.ts", import.meta.url), { type: "module" });
  const worker = PDFWorker.create({ port });
  const opening = getDocument({
    data,
    worker,
    BinaryDataFactory: Beside,
    cMapUrl: "cmaps/",
    standardFontDataUrl: "standard_fonts/",
    // Its decoders in plain code: the window's policy lets no other run (vite.config.ts puts them there).
    wasmUrl: new URL(import.meta.env.DEV ? "/node_modules/pdfjs-dist/wasm/" : "pdf/", document.baseURI).href,
    useWasm: false,
    useWorkerFetch: false,
    maxImageSize: PIXELS,
    enableXfa: false,
    verbosity: 0,
  });
  const end = () => {
    void opening.destroy().catch(() => {});
    worker.destroy();
    port.terminate();
  };
  signal.addEventListener("abort", end, { once: true });
  try {
    const doc = await opening.promise;
    // From here on whoever has it ends it.
    signal.removeEventListener("abort", end);
    return { doc, end };
  } catch (failure) {
    end();
    throw new NotRead((failure as Error).name === "PasswordException" ? "password" : "damaged", failure);
  }
}
