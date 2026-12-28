import { browserHost } from "../lib/host";
import { onBars } from "../kit/findBars";
import type { CommandId } from "../lib/commandKeys";
import { controlsOf, focusField, pageInUse, type PageControls } from "../state/browserControls";
import { useTabs } from "../state/tabs";
import { useToasts } from "../state/toasts";
import { useWorkspaces } from "../state/workspaces";
import { addCommands, answer, commandsNow, keyed, type Command } from "./shortcuts";

/** On the page that is open on the side the person used last. */
const inPage = (act: (page: PageControls) => void) => () => {
  const page = controlsOf(pageInUse() ?? "");
  if (page) act(page);
};

/** What the keys do to a page, as in every browser. */
const PAGE: ({ id: CommandId } & Pick<Command, "repeat" | "run">)[] = [
  { id: "browser-focus-address", repeat: false, run: () => focusField(pageInUse() ?? "") },
  { id: "browser-back", repeat: false, run: inPage((page) => page.back()) },
  { id: "browser-forward", repeat: false, run: inPage((page) => page.forward()) },
  { id: "browser-reload", repeat: false, run: inPage((page) => page.reload()) },
  { id: "browser-hard-reload", repeat: false, run: inPage((page) => page.hardReload()) },
  { id: "find", repeat: false, run: inPage((page) => page.find()) },
  { id: "print", repeat: false, run: inPage((page) => page.print()) },
  { id: "browser-devtools", repeat: false, run: inPage((page) => page.devtools()) },
  { id: "zoom-in", repeat: true, run: inPage((page) => page.zoom(1)) },
  { id: "zoom-out", repeat: true, run: inPage((page) => page.zoom(-1)) },
  { id: "zoom-reset", repeat: false, run: inPage((page) => page.zoom(0)) },
];
addCommands(PAGE.flatMap((command) => keyed({ ...command, when: () => pageInUse() !== null })));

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
