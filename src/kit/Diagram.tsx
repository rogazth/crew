import { useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { openLink } from "../lib/links";
import { CodeBox } from "./CodeBox";
import type { Drawing } from "./drawDiagram";
import { IconButton } from "./IconButton";
import { MarkdownDiagrams } from "./markdownDiagrams";
import { useNear } from "./useNear";

/** What draws them comes with the first one, and each kind of diagram with the first of its kind. */
type Drawer = typeof import("./drawDiagram");
let here: Drawer | null = null;
const drawer = () => import("./drawDiagram").then((module) => (here = module));

/** A source drawn, or null when it can't be. */
type Drawn = { of: string; drawing: Drawing | null };

function draw(text: string, box: HTMLElement): Drawn {
  try {
    return { of: text, drawing: here!.drawDiagram(text, box) };
  } catch {
    return { of: text, drawing: null };
  }
}

/**
 * A diagram an agent wrote, drawn once it is whole and near the screen; at once, in its first frame, if what draws it is here. Until then, and
 * when it can't be, there is its source, and a word that says which. `open`: more of it may be coming.
 */
export function Diagram({ text, open }: { text: string; open: boolean }) {
  const [near, seen] = useNear(true);
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const place = useRef<HTMLDivElement>(null);
  const show = useContext(MarkdownDiagrams);
  const done = drawn?.of === text;
  const drawing = done ? drawn.drawing : null;

  useLayoutEffect(() => {
    if (!open && !done && here?.isKindHere(text)) setDrawn(draw(text, box.current!));
  }, [open, done, text]);
  useEffect(() => {
    if (!near || open || done) return;
    let over = false;
    // Away from what serves it, it is its source, and asked for again the next time it comes near.
    void drawer().then(({ kindOf }) => kindOf(text)).then(() => over || setDrawn(draw(text, box.current!)), () => {});
    return () => void (over = true);
  }, [near, open, done, text]);

  const enlarge = () => {
    const from = place.current!;
    void here!.diagramFile(drawing!, from).then((picture) => show!(picture, from), () => {});
  };
  const failed = done && !drawing;
  return (
    <CodeBox
      ref={(element) => {
        box.current = element;
        return element ? seen(element) : undefined;
      }}
      head={open ? "Writing a diagram" : failed ? "This diagram can’t be drawn" : "Diagram"}
      text={text}
      label="Copy source"
      aside={drawing && show && <IconButton icon="expand" label="Open large" onClick={enlarge} />}
    >
      {drawing && <Picture ref={place} drawing={drawing} onOpen={show ? enlarge : undefined} />}
      <pre className={drawing ? "md-source" : open || failed ? "sides" : "sides md-wait"} data-by-scroll>
        <code>{text}</code>
      </pre>
    </CodeBox>
  );
}

/** As large as it is, or as its place lets it be. A press on it opens it large, but on one of its links. */
function Picture({ drawing: { svg, width, height }, onOpen, ref }: { drawing: Drawing; onOpen: (() => void) | undefined; ref: React.RefObject<HTMLDivElement | null> }) {
  useLayoutEffect(() => ref.current!.replaceChildren(svg.cloneNode(true)), [svg, ref]);
  const press = (event: MouseEvent) => {
    const link = (event.target as Element).closest("a");
    if (!link) return onOpen?.();
    event.preventDefault();
    const href = link.getAttribute("href") ?? link.getAttributeNS("http://www.w3.org/1999/xlink", "href");
    if (href) openLink(href, event);
  };
  return <div ref={ref} className="md-diagram" data-opens={onOpen ? "" : undefined} style={{ "--w": `${width}px`, "--ratio": width / height } as CSSProperties} onClick={press} />;
}
