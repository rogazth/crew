import { TextLayer, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { openLink } from "../../lib/links";
import { useNear } from "../useNear";
import { Waiting } from "../Waiting";
import { openPdf } from "./openPdf";
import { useMade, type ViewProps } from "./useBytes";
import { useWidth } from "./useWidth";
import "./pdf.css";

const WIDEST = 900;
/** The most that is drawn of a page, in dots. */
const DOTS = 16_000_000;

export default function Pdf({ name, source, onFail }: ViewProps) {
  const [box, width] = useWidth();
  const open = useMade(source, onFail, async (bytes, signal) => {
    const { doc, end } = await openPdf(bytes, signal);
    const { width: across, height: down } = (await doc.getPage(1)).getViewport({ scale: 1 });
    return { doc, end, across, down };
  }, ({ end }) => end());
  return (
    <div ref={box} role="document" aria-label={name} className="flex w-full flex-1 flex-col items-center gap-4">
      {!open ? (
        <Waiting />
      ) : (
        width > 0 && Array.from({ length: open.doc.numPages }, (_, at) => <Sheet key={at} doc={open.doc} number={at + 1} first={open} width={Math.min(WIDEST, width)} />)
      )}
    </div>
  );
}

type Link = { at: { left: number; top: number; width: number; height: number }; url: string | null; dest: unknown };

/** One page. It is drawn while it is near the screen, and until it was once, it is as large as the first. */
function Sheet({ doc, number, first, width }: { doc: PDFDocumentProxy; number: number; first: { across: number; down: number }; width: number }) {
  const [near, ref] = useNear(true);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const [links, setLinks] = useState<Link[]>([]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const size = page?.getViewport({ scale: 1 }) ?? { width: first.across, height: first.down };
  const scale = width / size.width;

  useEffect(() => {
    if (!near || page) return;
    let left = false;
    doc.getPage(number).then((one) => left || setPage(one), () => {});
    return () => void (left = true);
  }, [near, page, doc, number]);

  useEffect(() => {
    if (!near || !page) return;
    const [at, over] = [canvas.current!, words.current!];
    const viewport = page.getViewport({ scale });
    const dots = Math.min(devicePixelRatio, Math.sqrt(DOTS / (viewport.width * viewport.height)));
    // Drawn apart, so what is seen of it stays until it is whole.
    const paper = document.createElement("canvas");
    [paper.width, paper.height] = [Math.floor(viewport.width * dots), Math.floor(viewport.height * dots)];
    const task: RenderTask = page.render({ canvas: paper, viewport, transform: [dots, 0, 0, dots, 0, 0] });
    let text: TextLayer | null = null;
    let left = false;
    task.promise.then(
      () => {
        if (left) return;
        [at.width, at.height] = [paper.width, paper.height];
        at.getContext("2d")!.drawImage(paper, 0, 0);
        over.replaceChildren();
        text = new TextLayer({ textContentSource: page.streamTextContent(), container: over, viewport });
        text.render().catch(() => {});
      },
      () => {},
    );
    page.getAnnotations().then(
      (notes) => {
        if (left) return;
        const found = notes.filter((note) => note.subtype === "Link" && (note.url || note.dest));
        setLinks(
          found.map((note) => {
            const flat = page.getViewport({ scale: 1 });
            const [a, b] = flat.convertToViewportPoint(note.rect[0], note.rect[1]) as [number, number];
            const [c, d] = flat.convertToViewportPoint(note.rect[2], note.rect[3]) as [number, number];
            return { at: { left: Math.min(a, c), top: Math.min(b, d), width: Math.abs(c - a), height: Math.abs(d - b) }, url: note.url ?? null, dest: note.dest };
          }),
        );
      },
      () => {},
    );
    return () => {
      left = true;
      task.cancel();
      text?.cancel();
    };
  }, [near, page, scale]);
  // What is far off holds no picture.
  useEffect(() => {
    if (near) return;
    const at = canvas.current!;
    at.width = at.height = 0;
    words.current!.replaceChildren();
  }, [near]);

  const follow = async (dest: unknown) => {
    const to = typeof dest === "string" ? await doc.getDestination(dest) : (dest as unknown[]);
    const target: unknown = to?.[0];
    const index = typeof target === "number" ? target : target ? await doc.getPageIndex(target as Parameters<PDFDocumentProxy["getPageIndex"]>[0]).catch(() => -1) : -1;
    canvas.current?.closest("[role=document]")?.children[index]?.scrollIntoView({ block: "start" });
  };
  const part = (value: number, of: number) => `${(value / of) * 100}%`;
  return (
    <div
      ref={ref}
      role="group"
      aria-label={`Page ${number}`}
      style={{ width, height: size.height * scale, "--total-scale-factor": scale * (page?.userUnit ?? 1), "--scale-round-x": "1px", "--scale-round-y": "1px" } as React.CSSProperties}
      className="relative flex-none overflow-hidden rounded-r1 bg-white shadow-lift"
    >
      <canvas ref={canvas} className="absolute inset-0 size-full" />
      <div ref={words} className="pdf-words" />
      {near &&
        links.map(({ at, url, dest }, index) => (
          <a
            key={index}
            href={url ?? "#"}
            aria-label={url ?? "Go to its page"}
            style={{ left: part(at.left, size.width), top: part(at.top, size.height), width: part(at.width, size.width), height: part(at.height, size.height) }}
            className="absolute z-2"
            onClick={(event) => {
              event.preventDefault();
              if (url) openLink(url, event);
              else void follow(dest);
            }}
          />
        ))}
    </div>
  );
}
