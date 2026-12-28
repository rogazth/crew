import { useEffect, useLayoutEffect, useRef } from "react";
import { followRun, readRun } from "../../lib/serviceOutput";
import { runAt, type Place, type Service } from "../../lib/services";
import { placeLeft } from "../../state/subviews";
import { OutputView } from "./OutputView";

/** What a service prints in one place: as it comes while it is up, and what it left once it is not. It is fourteen lines high and its lines are
 *  cut by its air and not by its edge, so at the end, where it stays, the first one is whole. A line too long goes on under itself, further in. */
export function Output({ service, place }: { service: Service; place: Place }) {
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<OutputView>(null);
  const { id, workspaceId, envId } = service;
  const run = runAt(service, place);
  const { streamId = null, ptyId = "", runCursor: from = 0, logCursor: upTo = 0 } = run ?? {};

  useLayoutEffect(() => {
    view.current = new OutputView(box.current!, `${placeLeft(workspaceId, "services", id)}\n${place ?? ""}`);
    return () => view.current?.close();
  }, [workspaceId, id, place]);
  // A new run is another stream.
  useEffect(() => (streamId === null ? undefined : followRun({ envId, ptyId, streamId }, view.current!)), [envId, ptyId, streamId]);
  // Once it is over, what it left grows with its last words: `upTo`.
  useEffect(() => (streamId === null ? readRun({ envId, workspaceId, id, place, from }, view.current!) : undefined), [streamId, envId, workspaceId, id, place, from, upTo]);

  return (
    <div className="group relative rounded-r3 bg-card py-3 shadow-lift has-[:focus-visible]:shadow-field">
      <div
        ref={box}
        role="region"
        aria-label="Output"
        tabIndex={0}
        className="h-63 overflow-y-auto px-3.5 font-mono text-mini/4.5 text-t2 outline-none select-text [text-indent:4ch_hanging_each-line] @min-[560px]:[text-indent:8ch_hanging_each-line]"
      />
      <p className="pointer-events-none absolute inset-0 hidden place-items-center text-t3 group-has-data-none:grid">No output yet</p>
    </div>
  );
}
