import { useEffect, useRef, type MouseEvent } from "react";
import { IconButton } from "../../kit/IconButton";
import { presetSize } from "../../lib/browser/size";
import { controlsOf, useAddress } from "../../state/browserControls";
import { useDriven } from "../../state/browserHolds";
import { liveOf, useLive } from "../../state/browserPages";
import { setSize, useSizes } from "../../state/browserSizes";
import { AddressField } from "./AddressField";
import { Downloads } from "./Downloads";
import { HeldBack } from "./HeldBack";
import { More } from "./More";
import { SizeBar } from "./SizeBar";
import { WayButton } from "./WayButton";

/** What is done with a page, over it. While an agent has the page it only says where it is. */
export function Bar({ id, workspaceId }: { id: string; workspaceId: string }) {
  const loading = useLive((state) => liveOf(state, id).loading);
  const address = useAddress(id);
  const driven = useDriven(id);
  const sized = useSizes((sizes) => id in sizes);
  const toggle = useRef<HTMLButtonElement>(null);
  const fill = ({ detail }: MouseEvent) => {
    setSize(id, null);
    // One who pressed it with the keys goes on from where it is turned on.
    if (detail === 0) toggle.current?.focus();
  };
  return (
    <div className="@container relative flex-none">
      <div role="toolbar" aria-label="Page" className="flex h-11 items-center gap-0.5 px-2.5">
        <WayButton id={id} way="back" />
        <WayButton id={id} way="forward" />
        {loading ? (
          <IconButton icon="x" label="Stop" disabled={driven} onClick={() => controlsOf(id)?.stop()} />
        ) : (
          <IconButton icon="restart" label="Reload" disabled={!address || driven} onClick={() => controlsOf(id)?.reload()} />
        )}
        <AddressField id={id} workspaceId={workspaceId} />
        <HeldBack id={id} />
        <Downloads />
        <IconButton ref={toggle} icon="responsive" label="Responsive view" aria-pressed={sized} disabled={!address || driven} onClick={() => setSize(id, sized ? null : presetSize("phone"))} />
        <More id={id} workspaceId={workspaceId} />
      </div>
      {sized && <SizeBar id={id} onClose={fill} />}
      <Loading on={loading} />
    </div>
  );
}

/** A thin line while the page comes. It is moved here and not drawn again: a page can start and stop many times. */
function Loading({ on }: { on: boolean }) {
  const line = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!on) return;
    const { dataset } = line.current!;
    delete dataset.end;
    dataset.on = "";
    return () => {
      dataset.end = "";
      setTimeout(() => {
        if (dataset.end === undefined) return;
        delete dataset.on;
        setTimeout(() => dataset.on === undefined && delete dataset.end, 200);
      }, 160);
    };
  }, [on]);
  return <span ref={line} aria-hidden className="pg-load" />;
}
