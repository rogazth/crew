import { Menu } from "@base-ui/react/menu";
import { useRef, useState } from "react";
import { IconButton } from "../../kit/IconButton";
import { MenuItem, MenuPopup } from "../../kit/Menu";
import { siteName } from "../../lib/browser/url";
import { browserHost } from "../../lib/host";
import { controlsOf } from "../../state/browserControls";
import { useDriven } from "../../state/browserHolds";
import { liveOf, useLive } from "../../state/browserPages";

/** Held this long, it says every page that way. */
const HOLD_MS = 400;
const MOST = 12;

type Entry = { index: number; name: string };

/** The pages that way, the nearest first. */
async function entriesOf(id: string, way: "back" | "forward"): Promise<Entry[]> {
  const { contents } = liveOf(useLive.getState(), id);
  const stack = contents === null ? null : await browserHost()?.snapshot(contents);
  if (!stack) return [];
  const all = stack.entries.map(({ title, url }, index) => ({ index, name: title || siteName(url) }));
  return (way === "back" ? all.slice(0, stack.index).toReversed() : all.slice(stack.index + 1)).slice(0, MOST);
}

/** Back, or forward: one page with a press, any of them held down or with a right click. */
export function WayButton({ id, way }: { id: string; way: "back" | "forward" }) {
  const driven = useDriven(id);
  const can = useLive((state) => liveOf(state, id)[way]) && !driven;
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const held = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** It opened the list, so letting go of it is not a press. */
  const opened = useRef(false);
  const open = async () => {
    const found = await entriesOf(id, way);
    // With one page there is no list: it is what a press goes to.
    if (found.length < 2) return;
    opened.current = true;
    setEntries(found);
  };
  return (
    <>
      <IconButton
        ref={button}
        icon={way}
        label={way === "back" ? "Back" : "Forward"}
        disabled={!can}
        // In a narrow side the address needs its room while there is nowhere to go.
        className={way === "forward" ? "@max-[400px]:disabled:hidden" : ""}
        aria-expanded={entries ? true : undefined}
        onPointerDown={({ button }) => {
          opened.current = false;
          if (button === 0) held.current = setTimeout(() => void open(), HOLD_MS);
        }}
        onPointerUp={() => clearTimeout(held.current)}
        onPointerLeave={() => clearTimeout(held.current)}
        onContextMenu={(event) => {
          event.preventDefault();
          void open();
        }}
        onClick={() => {
          if (!opened.current) controlsOf(id)?.[way]();
          opened.current = false;
        }}
      />
      <Menu.Root open={entries !== null} modal={false} onOpenChange={(next) => next || setEntries(null)}>
        <MenuPopup anchor={button} label={way === "back" ? "Pages before" : "Pages after"} finalFocus={false}>
          {entries?.map(({ index, name }) => (
            <MenuItem key={index} onClick={() => controlsOf(id)?.goTo(index)}>
              {name}
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu.Root>
    </>
  );
}
