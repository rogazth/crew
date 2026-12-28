import { Dialog } from "@base-ui/react/dialog";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { DrawerGrip } from "../../kit/DrawerHead";
import { isInCorner } from "../../kit/inCorner";
import { useComes } from "../../kit/useComes";
import { PRETENDS } from "../../lib/pretend";
import { closePalette, usePalette } from "../../state/palette";
import { readShelf } from "../../state/paletteFiles";
import { watchEveryChat } from "../../state/paletteReach";
import { lookAtThings } from "../../state/paletteThings";
import { closeSettings } from "../../state/settings";
import { giveOwed } from "../../state/takesKeys";
import { Finder } from "./Finder";
import type { Window } from "./item";
import { look } from "./offered";
import { giveKeysBack } from "./open";
import { Rename } from "./Rename";
import { ShapeLook } from "./ShapeLook.pretend";

/** One field to go anywhere and do anything, over a veil. Its top stays where it is, whatever is found. */
export default function PaletteDialog({ window }: { window: Window }) {
  const open = usePalette((state) => state.open);
  const time = usePalette((state) => state.time);
  const comes = useComes(open);
  /** Whether it was left for somewhere else: then the keys are not taken back to where they were. */
  const left = useRef(false);
  useEffect(() => {
    if (!open) return;
    left.current = false;
    // What was made or came on since the last time.
    watchEveryChat();
    void readShelf();
    const stop = lookAtThings();
    // Once it is on screen, a search nobody sees: the first one reads hundreds of names for the first time, and the first letter does not wait for that.
    const idle = requestIdleCallback(() => look("first", window));
    return () => {
      stop();
      cancelIdleCallback(idle);
    };
  }, [open, window]);
  const press = (event: KeyboardEvent) => {
    // While it leaves it still has the keys, and the ones that open it are for the window.
    const hit = open ? window.closing(event.nativeEvent) : null;
    if (!hit) return;
    event.preventDefault();
    event.stopPropagation();
    if (hit.run) closePalette();
  };
  return (
    <Dialog.Root open={comes} onOpenChange={(next, { event }) => next || (PRETENDS && isInCorner(event)) || closePalette()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="no-drag fixed inset-0 z-30 bg-veil transition-opacity duration-160 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup
          // The window's own shortcuts look for it (shell/shortcuts.ts).
          aria-modal
          aria-label="Search"
          finalFocus={() => {
            if (left.current) giveOwed();
            else giveKeysBack();
            return false;
          }}
          onKeyDown={press}
          className="no-drag fixed top-[14%] left-1/2 z-30 w-[min(600px,calc(100%-40px))] -translate-x-1/2 overflow-hidden rounded-r3 bg-sheet shadow-dialog outline-none transition-[opacity,scale] duration-160 ease-out data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-120 data-starting-style:scale-98 data-starting-style:opacity-0"
        >
          <DrawerGrip />
          {PRETENDS && open && <ShapeLook />}
          <Pages
            key={time}
            window={window}
            onDone={(gone) => {
              left.current = gone;
              if (gone) closeSettings();
              closePalette();
            }}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** What it holds: the list, or another name for a chat. */
function Pages({ window, onDone }: { window: Window; onDone: (gone: boolean) => void }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  if (renaming) return <Rename id={renaming} onBack={() => setRenaming(null)} onDone={() => onDone(false)} />;
  return <Finder window={window} onRename={setRenaming} onDone={onDone} />;
}
