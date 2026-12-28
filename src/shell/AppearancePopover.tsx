import { Popover } from "@base-ui/react/popover";
import { IconButton } from "../kit/IconButton";
import { POPUP } from "../kit/popup";
import { Segmented } from "../kit/Segmented";
import { COLOR_MODES, setColorMode, useColorMode } from "../state/colorMode";
import { LAYOUTS, setLayout, useFrame } from "../state/frame";
import { useMedia } from "../kit/useMedia";
import { PHONE } from "../lib/media";

/** How the window looks, until Settings have a section for it. */
export function AppearancePopover() {
  const layout = useFrame((state) => state.layout);
  const mode = useColorMode((state) => state.mode);
  // It has one layout, and its colours are the system's.
  if (useMedia(PHONE)) return null;
  return (
    <Popover.Root>
      <Popover.Trigger render={<IconButton icon="theme" label="Appearance" />} />
      <Popover.Portal>
        <Popover.Positioner side="top" align="end" sideOffset={6} collisionPadding={8} className="z-20">
          <Popover.Popup aria-label="Appearance" className={`${POPUP} gap-1`}>
            {mode && <Segmented label="Theme" options={COLOR_MODES} value={mode} onChange={setColorMode} />}
            <Segmented label="Layout" options={LAYOUTS} value={layout} onChange={setLayout} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
