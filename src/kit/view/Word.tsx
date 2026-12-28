// eslint-disable-next-line no-restricted-syntax -- a package is called so
import { renderAsync } from "docx-preview";
import { useEffect, useRef } from "react";
import { NotRead } from "../../lib/fileProblem";
import { openLink } from "../../lib/links";
import { checkOffice } from "../../lib/officeZip";
import { Waiting } from "../Waiting";
import { useMade, type ViewProps } from "./useBytes";
import { useWidth } from "./useWidth";

const LOOK = `
:host { color-scheme: only light; }
img:not([src]), img[src=""], img[src="null"], img[src="undefined"] { visibility: hidden; }
.docx-wrapper { background: none !important; padding: 2px !important; gap: 16px; align-items: center; display: flex; flex-flow: column; }
.docx-wrapper > section.docx { margin: 0 !important; box-shadow: var(--lift); border-radius: var(--radius-r1); flex: none; overflow: hidden; }
`;

/** A Word document, page after page. Its own styles stay in a tree of its own, and nothing of it leaves its box. */
export default function Word({ name, source, onFail }: ViewProps) {
  const [box, width] = useWidth();
  const host = useRef<HTMLDivElement>(null);
  const made = useMade(source, onFail, async (bytes) => {
    checkOffice(await bytes.arrayBuffer());
    const [body, styles] = [document.createElement("div"), document.createElement("div")];
    try {
      await renderAsync(bytes, body, styles, { renderAltChunks: false, useBase64URL: true, renderComments: false, renderChanges: false });
    } catch (failure) {
      throw new NotRead("damaged", failure);
    }
    for (const link of body.querySelectorAll("a[href]")) if (!/^(?:#|https?:|mailto:)/i.test(link.getAttribute("href")!)) link.removeAttribute("href");
    return { body, styles };
  });
  useEffect(() => {
    if (!made) return;
    const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: "open" });
    const look = document.createElement("style");
    look.textContent = LOOK;
    root.replaceChildren(made.styles, look, made.body);
    const press = (event: Event) => {
      const link = (event.target as Element).closest("a");
      if (!link) return;
      event.preventDefault();
      const to = link.getAttribute("href") ?? "";
      if (to.startsWith("#")) root.getElementById(to.slice(1))?.scrollIntoView({ block: "start" });
      else if (/^(?:https?|mailto):/i.test(to)) openLink(to, event as MouseEvent);
    };
    root.addEventListener("click", press);
    return () => root.removeEventListener("click", press);
  }, [made]);
  useEffect(() => {
    if (!made || !width) return;
    const at = host.current!;
    at.style.zoom = "1";
    const wide = Math.max(0, ...[...made.body.querySelectorAll<HTMLElement>("section.docx")].map((page) => page.offsetWidth));
    at.style.zoom = String(Math.min(1, width / wide));
  }, [made, width]);
  return (
    <div ref={box} role="document" aria-label={name} className="flex w-full flex-1 flex-col">
      {!made && <Waiting />}
      <div ref={host} hidden={!made} className="w-full select-text [contain:layout_paint]" />
    </div>
  );
}
