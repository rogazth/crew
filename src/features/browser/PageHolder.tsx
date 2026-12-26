import { useEffect, useLayoutEffect, useRef } from "react";
import { controlsOf, whereIs } from "../../state/browserControls";
import { useDriven, useHolds } from "../../state/browserHolds";
import { useLoaded } from "../../state/browserLoaded";
import { closeOver } from "../../state/frame";
import { liveOf, useLive } from "../../state/browserPages";
import { followSize } from "../../state/browserSizes";
import { Driven } from "./Driven";
import { FindBar } from "./FindBar";
import { endFind, useFinds } from "./finding";
import { takesKeys } from "../../state/takesKeys";
import { PageCover } from "./PageCover";
import { PagePrompts } from "./PagePrompts";
import { Sized } from "./Sized";
import { runPage } from "./runPage";

/** A page that is loaded, and what lies over it: what it asks, what is looked for in it, why it does not show. */
export function PageHolder({ id }: { id: string }) {
  const side = useLoaded(({ places }) => places[id]?.side);
  const shown = useLoaded(({ places }) => places[id]?.shown ?? false);
  const run = useLive((state) => liveOf(state, id).run);
  const finding = useFinds((finds) => Boolean(finds[id]));
  const held = useHolds((holds) => holds[id] !== undefined);
  const driven = useDriven(id);
  const holder = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => followSize(id, holder.current!), [id]);
  // Its end comes before its element leaves the document, which ends the page: there is something to save first.
  useLayoutEffect(() => runPage(id, box.current!), [id, run]);
  useEffect(() => {
    if (!shown) return;
    if (takesKeys(whereIs(id)?.side)) controlsOf(id)?.focus();
    const page = box.current!;
    // A page that goes out of sight with the keys would take them out of the window.
    return () => {
      if (page.contains(document.activeElement)) {
        (document.activeElement as HTMLElement).blur();
        window.focus();
      }
    };
  }, [id, shown]);
  useEffect(() => {
    if (driven) endFind(id);
  }, [id, driven]);
  return (
    <div ref={holder} data-page={id} data-side={side} data-shown={shown || undefined} data-driven={held || undefined} className="pg" onPointerDown={side === "middle" ? closeOver : undefined} style={{ positionAnchor: `--page-${id}` }}>
      <div ref={box} className="pg-box" />
      <PageCover id={id} />
      <Driven id={id} />
      {!driven && <Sized id={id} />}
      {finding && <FindBar id={id} />}
      <PagePrompts id={id} />
    </div>
  );
}
