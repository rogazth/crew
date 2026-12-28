import { browserHost } from "../lib/host";
import { onBars } from "../kit/findBars";
import { IS_MAC } from "../lib/platform";
import { controlsOf, focusField, pageInUse, type PageControls } from "../state/browserControls";
import { useTabs } from "../state/tabs";
import { useToasts } from "../state/toasts";
import { useWorkspaces } from "../state/workspaces";
import { addCommands, answer, commandsNow, type Command } from "./shortcuts";

/** On the page that is open on the side the person used last. */
const inPage = (act: (page: PageControls) => void) => () => {
  const page = controlsOf(pageInUse() ?? "");
  if (page) act(page);
};

/** What the keys do to a page, as in every browser. */
const KEYS: Omit<Command, "when">[] = [
  { id: "browser-focus-address", keys: "Mod+L", repeat: false, run: () => focusField(pageInUse() ?? "") },
  { id: "browser-back", keys: { key: "[", mod: true }, repeat: false, run: inPage((page) => page.back()) },
  { id: "browser-forward", keys: { key: "]", mod: true }, repeat: false, run: inPage((page) => page.forward()) },
  { id: "browser-reload", keys: "Mod+R", repeat: false, run: inPage((page) => page.reload()) },
  { id: "browser-hard-reload", keys: "Mod+Shift+R", repeat: false, run: inPage((page) => page.hardReload()) },
  { id: "find", keys: "Mod+F", repeat: false, run: inPage((page) => page.find()) },
  { id: "print", keys: "Mod+P", repeat: false, run: inPage((page) => page.print()) },
  // As the Mac's browsers have it, and Ctrl+Shift+I for the rest.
  { id: "browser-devtools", keys: IS_MAC ? { key: "i", mod: true, alt: true } : "Mod+Shift+I", repeat: false, run: inPage((page) => page.devtools()) },
  // The + is the = without Shift on many keyboards.
  ...[{ key: "+", mod: true }, { key: "=", mod: true }, { key: "+", mod: true, shift: true }].map((keys) => ({ id: "zoom-in", keys, repeat: true, run: inPage((page) => page.zoom(1)) })),
  { id: "zoom-out", keys: { key: "-", mod: true }, repeat: true, run: inPage((page) => page.zoom(-1)) },
  { id: "zoom-reset", keys: "Mod+0", repeat: false, run: inPage((page) => page.zoom(0)) },
];
addCommands(KEYS.map((command) => ({ ...command, when: () => pageInUse() !== null })));

/** A page that has the keys has all of them. Main knows which are the window's, and sends those back. The answer ends it. */
export function answerPages(): () => void {
  const host = browserHost();
  if (!host) return () => {};
  let said: Command[] = [];
  const say = () => {
    const now = commandsNow();
    if (now.length === said.length) return;
    said = now;
    host.setCommands(now.map(({ id, keys, repeat }) => ({ id, keys, repeat })));
  };
  say();
  const stops = [useTabs.subscribe(say), useWorkspaces.subscribe(say), useToasts.subscribe(say), onBars(say), host.onCommand((id) => answer({ id, run: true }))];
  return () => stops.forEach((stop) => stop());
}
