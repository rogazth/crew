import { Dialog } from "@base-ui/react/dialog";
import { DownloadIcon, FolderOpenIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { Button } from "../../chrome/kit";
import { FileTypeIcon } from "../../chrome/FileTypeIcon";
import { readFileBase64 } from "../../lib/api";
import { formatBytes } from "../../lib/attachments";
import type { AttachedFile } from "../../lib/blocks";
import { opensAsProgram } from "../../lib/browser/files";
import { LOCAL } from "../../lib/client/registry";
import {
  bytesOf,
  downloadBytes,
  OPEN_IN_DEFAULT_APP,
  parseTable,
  previewKind,
  separatorOf,
  showInFiles,
  textOf,
} from "../../lib/filePreview";
import { goneText, hasGone, isGone } from "../../lib/goneFile";
import { filesHost, openUrl } from "../../lib/host";
import { useChatEnv } from "./context";
import { Markdown } from "./Markdown";

/** Past this many rows a table shows the first ones and says it left the rest out. */
const TABLE_ROWS = 2000;
/** Past this much text, the rest is left out: a preview, not an editor. */
const TEXT_CHARS = 400_000;
/** PDF pages drawn at most. */
const PDF_PAGES = 300;

type Load =
  | { state: "loading" }
  | { state: "ready"; bytes: Uint8Array<ArrayBuffer> }
  /** Not a kind anything here draws: nothing was read. */
  | { state: "unsupported" }
  /** The read failed: `gone` when the file isn't there, so there is nothing to save either. */
  | { state: "failed"; reason: string; gone: boolean };

type Failed = Extract<Load, { state: "failed" }>;

const goneFrom = (path: string): Failed => ({ state: "failed", reason: goneText(path).reason, gone: true });

/** Why a read failed, in words: the daemon's are Rust's. */
function failureOf(error: unknown, path: string): Failed {
  if (isGone(error)) return goneFrom(path);
  const text = error instanceof Error ? error.message : String(error);
  if (/too large/i.test(text)) return { state: "failed", reason: "It's too large to preview.", gone: false };
  return { state: "failed", reason: "It couldn't be read.", gone: false };
}

/**
 * A file shown over the chat, on the image viewer's scrim: a PDF's pages, a
 * Word document's, a table, a note, plain text. Anything it cannot draw says
 * so and offers what can: the app the system opens it with, the folder it is
 * in, a copy saved where the person picks.
 */
export function FilePreview({
  file,
  onClose,
  returnFocus,
}: {
  file: AttachedFile;
  onClose: () => void;
  /** Where the focus goes once it closes; nowhere when absent, so the card that opened it wears no ring. */
  returnFocus?: () => HTMLElement | null;
}) {
  const kind = previewKind(file.name);
  const env = useChatEnv();
  const [load, setLoad] = useState<Load>(kind === "none" ? { state: "unsupported" } : { state: "loading" });
  // A drawing that fails (a damaged PDF, a .docx that isn't one) falls back the same way a read does.
  const [broken, setBroken] = useState(false);
  // What an action said when it could not do what was asked.
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setOpen(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    let cancelled = false;
    if (kind === "none") {
      // Nothing is read, so whether it is still there is asked: an app opened on nothing would say it worse.
      hasGone(file.path, env).then((gone) => !cancelled && gone && setLoad(goneFrom(file.path)), () => undefined);
      return () => {
        cancelled = true;
      };
    }
    readFileBase64(file.path, env).then(
      ({ data }) => !cancelled && setLoad({ state: "ready", bytes: bytesOf(data) }),
      (error: unknown) => !cancelled && setLoad(failureOf(error, file.path)),
    );
    return () => {
      cancelled = true;
    };
  }, [env, file.path, kind]);

  const readsAsText = kind === "markdown" || kind === "table" || kind === "text";
  const text = useMemo(() => (load.state === "ready" && readsAsText ? textOf(load.bytes) : null), [load, readsAsText]);

  const host = filesHost();
  const local = !!host && env === LOCAL;
  // An app or a script is never opened from here: its folder is.
  const openExternally =
    local && !opensAsProgram(file.path)
      ? () => void host.openExternal(file.path).then((message) => setNotice(message || null), () => setNotice("Couldn't open it."))
      : undefined;
  const reveal = local ? () => void host.reveal(file.path) : undefined;
  const save = () =>
    void (async () => (load.state === "ready" ? load.bytes : bytesOf((await readFileBase64(file.path, env)).data)))().then(
      (bytes) => downloadBytes(bytes, file.name),
      (error: unknown) => setNotice(`Couldn't save a copy. ${failureOf(error, file.path).reason}`),
    );

  const gone = load.state === "failed" && load.gone;
  let body: ReactNode;
  if (load.state === "loading") body = <p className="m-auto text-[13px] text-text-muted">Loading {file.name}…</p>;
  else if (load.state !== "ready" || broken || (readsAsText && text === null)) {
    const reason = load.state === "failed" ? load.reason : "";
    body = gone ? (
      <NoPreview file={file} title={goneText(file.path).line} reason={reason} />
    ) : (
      <NoPreview file={file} reason={reason} onOpen={openExternally} onReveal={reveal} onSave={save} />
    );
  } else if (kind === "pdf") body = <PdfView bytes={load.bytes} onFail={() => setBroken(true)} />;
  else if (kind === "docx") body = <DocxView bytes={load.bytes} onFail={() => setBroken(true)} />;
  else if (kind === "markdown") body = <div className="crew-preview-doc"><Markdown text={clip(text!)} streaming={false} /></div>;
  else if (kind === "table") body = <TableView text={text!} separator={separatorOf(text!, file.name)} />;
  else body = <pre className="crew-preview-text">{clip(text!)}</pre>;

  const size = file.size ?? (load.state === "ready" ? load.bytes.length : undefined);
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && setOpen(false)} onOpenChangeComplete={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="crew-lightbox-scrim" />
        <Dialog.Popup
          finalFocus={() => returnFocus?.() ?? false}
          className="crew-lightbox"
          aria-label={file.name}
          onClick={(event) => event.target === event.currentTarget && setOpen(false)}
        >
          <div className="crew-preview">
            <header className="crew-preview-head">
              <FileTypeIcon name={file.name} className="size-4" />
              <span className="min-w-0 truncate font-medium text-text">{file.name}</span>
              {size !== undefined && <span className="shrink-0 text-text-muted tabular-nums">{formatBytes(size)}</span>}
              <span className="flex-1" />
              {notice && (
                <span role="status" className="min-w-0 truncate text-[12px] text-danger" title={notice}>
                  {notice}
                </span>
              )}
              {reveal && !gone && (
                <HeadButton label={showInFiles()} onClick={reveal}>
                  <FolderOpenIcon className="size-4" />
                </HeadButton>
              )}
              {!gone && (
                <HeadButton label="Save a copy" onClick={save}>
                  <DownloadIcon className="size-4" />
                </HeadButton>
              )}
              <Dialog.Close aria-label="Close" title="Close" className="crew-preview-btn">
                <XIcon className="size-4" />
              </Dialog.Close>
            </header>
            <div className="crew-preview-body">{body}</div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function clip(text: string): string {
  return text.length > TEXT_CHARS ? `${text.slice(0, TEXT_CHARS)}\n\n…` : text;
}

function HeadButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="crew-preview-btn">
      {children}
    </button>
  );
}

/** What stands in for a file the viewer cannot draw: what it is, and where it can be seen. */
function NoPreview({
  file,
  title = "There's no preview for this file",
  reason,
  onOpen,
  onReveal,
  onSave,
}: {
  file: AttachedFile;
  title?: string;
  reason: string;
  onOpen?: (() => void) | undefined;
  onReveal?: (() => void) | undefined;
  onSave?: (() => void) | undefined;
}) {
  const hint = reason || (onOpen ? "Open it in another app to see it." : onSave ? "Save a copy to open it in another app." : "");
  return (
    <div className="m-auto flex max-w-sm flex-col items-center gap-4 px-6 py-10 text-center">
      <span className="grid size-16 place-items-center rounded-2xl bg-fill">
        <FileTypeIcon name={file.name} className="size-8" />
      </span>
      <div className="flex flex-col gap-1">
        <p className="font-medium text-balance text-text">{title}</p>
        {hint && <p className="text-[13px] text-pretty text-text-muted">{hint}</p>}
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {onOpen && <Button onClick={onOpen}>{OPEN_IN_DEFAULT_APP}</Button>}
        {onReveal && <Button onClick={onReveal}>{showInFiles()}</Button>}
        {!onOpen && onSave && <Button onClick={onSave}>Save a copy</Button>}
      </div>
    </div>
  );
}

/** A PDF being closed: the next one waits for it, since pdf.js's worker refuses a document while it tears one down. */
let pdfClosing: Promise<void> = Promise.resolve();

/**
 * Every page of a PDF, as wide as the panel. A page is drawn as it nears the
 * view and let go once it is far from it: drawn pages are big, and a long
 * PDF holds hundreds.
 */
function PdfView({ bytes, onFail }: { bytes: Uint8Array<ArrayBuffer>; onFail: () => void }) {
  const pages = useRef<HTMLDivElement>(null);
  const fail = useRef(onFail);
  useEffect(() => {
    fail.current = onFail;
  });
  // The open document, and its first page's height over its width: what every placeholder starts at.
  const [opened, setOpened] = useState<{ doc: PDFDocumentProxy; ratio: number } | null>(null);

  // Opens the document; closing it is queued, so the next one waits for the worker to let go.
  useEffect(() => {
    let cancelled = false;
    let task: PDFDocumentLoadingTask | null = null;
    void (async () => {
      const [pdfjs, { PDF_ASSET_OPTIONS }] = await Promise.all([import("pdfjs-dist"), import("../../lib/pdfAssets")]);
      if (!pdfjs.GlobalWorkerOptions.workerPort) {
        const { default: PdfWorker } = await import("pdfjs-dist/build/pdf.worker.min.mjs?worker");
        pdfjs.GlobalWorkerOptions.workerPort = new PdfWorker();
      }
      await pdfClosing;
      if (cancelled) return;
      // The worker takes the buffer it is given: it gets a copy.
      task = pdfjs.getDocument({ data: bytes.slice(), ...PDF_ASSET_OPTIONS });
      const doc = await task.promise;
      const first = (await doc.getPage(1)).getViewport({ scale: 1 });
      if (!cancelled) setOpened({ doc, ratio: first.height / first.width });
    })().catch(() => !cancelled && fail.current());
    return () => {
      cancelled = true;
      setOpened(null);
      const closing = task;
      if (closing) pdfClosing = pdfClosing.then(() => closing.destroy()).catch(() => undefined);
    };
  }, [bytes]);

  // Lays out a placeholder per page at the first page's proportions, and draws each as it nears the view.
  useEffect(() => {
    const el = pages.current;
    if (!el || !opened) return;
    const { doc, ratio } = opened;
    let cancelled = false;
    const width = Math.min(900, el.clientWidth - 48);
    const drawing = new Map<number, RenderTask>();
    const draw = async (canvas: HTMLCanvasElement, number: number) => {
      if (drawing.has(number)) return;
      const page = await doc.getPage(number);
      if (cancelled || drawing.has(number)) return;
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: (width / base.width) * devicePixelRatio });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.height = `${(width * base.height) / base.width}px`;
      const render = page.render({ canvas, viewport });
      drawing.set(number, render);
      await render.promise;
    };
    const release = (canvas: HTMLCanvasElement, number: number) => {
      const render = drawing.get(number);
      if (!render) return;
      render.cancel();
      drawing.delete(number);
      // Zero frees its pixels; the style keeps its box, so nothing below it moves.
      canvas.width = 0;
      canvas.height = 0;
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const canvas = entry.target as HTMLCanvasElement;
          const number = Number(canvas.dataset.page);
          if (entry.isIntersecting) void draw(canvas, number).catch(() => undefined);
          else release(canvas, number);
        }
      },
      { root: el.parentElement, rootMargin: "1600px 0px" },
    );
    const count = Math.min(doc.numPages, PDF_PAGES);
    for (let number = 1; number <= count; number++) {
      const canvas = document.createElement("canvas");
      canvas.className = "crew-preview-page";
      canvas.dataset.page = String(number);
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `Page ${number} of ${doc.numPages}`);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${width * ratio}px`;
      el.append(canvas);
      observer.observe(canvas);
    }
    if (doc.numPages > count) {
      const more = document.createElement("p");
      more.className = "crew-preview-more";
      more.textContent = `Showing the first ${count} of ${doc.numPages} pages.`;
      el.append(more);
    }
    return () => {
      cancelled = true;
      observer.disconnect();
      for (const render of drawing.values()) render.cancel();
      el.replaceChildren();
    };
  }, [opened]);
  return <div ref={pages} className="crew-preview-pages" />;
}

/**
 * docx-preview's page styles, and ours over them. Both live in the shadow
 * root with the pages, so nothing a document says about its own styles
 * reaches the app around it.
 */
const DOCX_CSS = `
:host { display: block; }
.docx-wrapper.docx-wrapper { padding: 24px; background: transparent; }
.docx-wrapper.docx-wrapper > section.docx {
  margin-bottom: 16px;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.12), 0 8px 24px -12px rgb(0 0 0 / 0.2);
}
`;

/** A Word document's pages, as Word lays them out, scaled down to fit the panel. */
function DocxView({ bytes, onFail }: { bytes: Uint8Array<ArrayBuffer>; onFail: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const fail = useRef(onFail);
  useEffect(() => {
    fail.current = onFail;
  });
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const root = el.shadowRoot ?? el.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = DOCX_CSS;
    const body = document.createElement("div");
    root.replaceChildren(style, body);
    let cancelled = false;
    const fit = () => {
      const wrapper = body.querySelector<HTMLElement>(".docx-wrapper");
      const widest = Math.max(0, ...[...body.querySelectorAll<HTMLElement>("section.docx")].map((page) => page.offsetWidth));
      if (wrapper && widest > 0) wrapper.style.zoom = String(Math.min(1, (el.clientWidth - 48) / widest));
    };
    // Before the pages are drawn a fit finds nothing to scale; once they are, it scales them, and again as the panel resizes.
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    void (async () => {
      const { renderAsync } = await import("docx-preview");
      if (cancelled) return;
      // No embedded HTML ("alt chunks"): it would be a frame of the document's own markup inside the app.
      await renderAsync(new Blob([bytes]), body, body, {
        inWrapper: true,
        ignoreLastRenderedPageBreak: true,
        useBase64URL: true,
        renderAltChunks: false,
      });
      if (cancelled) return;
      fit();
    })().catch(() => !cancelled && fail.current());
    return () => {
      cancelled = true;
      watch.disconnect();
      root.replaceChildren();
    };
  }, [bytes]);
  return (
    <div
      ref={host}
      className="crew-preview-docx"
      // A link in the document opens in the browser, never in place of the app; one to a bookmark scrolls to it.
      onClick={(event) => {
        const link = event.nativeEvent.composedPath().find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement);
        if (!link) return;
        event.preventDefault();
        const href = link.getAttribute("href") ?? "";
        if (/^https?:\/\//i.test(href)) void openUrl(href);
        else if (href.startsWith("#")) host.current?.shadowRoot?.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView({ block: "start" });
      }}
    />
  );
}

/** A CSV or TSV as a table: the first row heads it, and it scrolls both ways. */
function TableView({ text, separator }: { text: string; separator: string }) {
  // The heading, the rows shown, and one more to know whether any were left out.
  const rows = useMemo(() => parseTable(text, separator, TABLE_ROWS + 2), [text, separator]);
  const [head = [], ...rest] = rows;
  const shown = rest.slice(0, TABLE_ROWS);
  const width = Math.max(head.length, ...shown.map((row) => row.length));
  const cells = (row: string[]) => Array.from({ length: width }, (_, index) => row[index] ?? "");
  return (
    <div className="crew-preview-table">
      <table>
        <thead>
          <tr>
            {cells(head).map((cell, index) => (
              <th key={index}>{cell}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((row, at) => (
            <tr key={at}>
              {cells(row).map((cell, index) => (
                <td key={index}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rest.length > TABLE_ROWS && <p className="crew-preview-more">Showing the first {TABLE_ROWS} rows.</p>}
    </div>
  );
}
