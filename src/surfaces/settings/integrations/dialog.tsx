// The page's one dialog frame: the backdrop fades in and out, the panel rises
// and drops away, and every sheet shares its header (a mark, a title, one line
// under it) and its footer.
import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { DialogHeader as SheetHeader } from "../../../chrome/DialogParts";
import { SURFACE } from "../../../chrome/kit";
import { ui, useUi } from "./lib";

export function Dialog({ label, width = "w-[460px]", children }: { label: string; width?: string; children: ReactNode }) {
  const { leaving, swapped } = useUi();
  const panel = useRef<HTMLDivElement>(null);
  // Opened from a button, focus is still on the page: take it so Escape reaches the dialog.
  useEffect(() => {
    const el = panel.current;
    if (el && !el.contains(document.activeElement)) el.focus();
  }, []);
  return createPortal(
    <div role="presentation" className={`fixed inset-0 z-50 ${leaving ? "pointer-events-none" : ""}`} onMouseDown={ui.close}>
      <div
        className={`absolute inset-0 bg-(--backdrop) ${leaving ? "dialog-backdrop-out" : swapped ? "" : "dialog-backdrop"}`}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          // A confirmation portalled from inside the sheet answers its own Escape.
          if (event.key !== "Escape" || !panel.current?.contains(event.target as Node)) return;
          event.stopPropagation();
          ui.close();
        }}
        className={`absolute top-[14vh] left-1/2 flex max-h-[76vh] ${width} max-w-[calc(100vw-32px)] -translate-x-1/2 flex-col overflow-hidden outline-none ${SURFACE} ${
          leaving ? "dialog-panel-out" : swapped ? "dialog-panel-swap" : "dialog-panel"
        }`}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

export { DialogBody, DialogFooter, DialogGroup, DialogRow } from "../../../chrome/DialogParts";

/** The chrome's header, closing this page's sheet unless told otherwise. */
export function DialogHeader(props: Omit<ComponentProps<typeof SheetHeader>, "onClose"> & { onClose?: () => void }) {
  return <SheetHeader {...props} onClose={props.onClose ?? ui.close} />;
}
