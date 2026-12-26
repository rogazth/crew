import { useEffect, useLayoutEffect, useRef } from "react";
import { doneAiming, useFileTabs } from "../../state/fileTabs";
import { Bars } from "./Bars";
import type { Doc } from "./doc";
import { recount } from "./finding";
import { setMode } from "./modes";

/** The text of a file, to write in. What was done in it is its doc's, so leaving the page loses nothing. */
export function Editor({ doc, comes }: { doc: Doc; /** The person came to it, and to write. */ comes: boolean }) {
  const place = useRef<HTMLDivElement>(null);
  const aim = useFileTabs((state) => state.aims[doc.key]);
  const first = useRef(comes);
  useLayoutEffect(() => {
    const close = doc.open(place.current!);
    if (first.current) doc.view!.focus();
    recount(doc);
    return close;
  }, [doc]);
  useEffect(() => {
    if (!aim) return;
    doc.goTo(aim.line, aim.column);
    doc.view!.focus();
    setMode(doc.key, "edit");
    doneAiming(doc.key);
  }, [doc, aim]);
  return (
    <div className="editor">
      <div ref={place} className="absolute inset-0" />
      <Bars doc={doc} />
    </div>
  );
}
