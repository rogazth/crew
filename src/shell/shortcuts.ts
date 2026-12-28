import { useEffect } from "react";
import { openPalette } from "../features/palette/open";
import { openNewWorkspace } from "../features/workspace/new/open";
import { stepOf } from "../kit/findBars";
import { MODIFIER_KEYS, resolveForward, type LiveCommand } from "../lib/keymap";
import { matches, NARROW } from "../lib/media";
import { IS_MAC } from "../lib/platform";
import { askFind, chatInUse } from "../state/chatFind";
import { closeOver, toggleSidebar } from "../state/frame";
import { leaveSettings, openSettings, overIs, settingsOpen } from "../state/settings";
import { canMakeWorkspace } from "../state/machineCan";
import { goToNewTab, newSession } from "../state/newSessions";
import { openSearch } from "../state/search";
import { closeTab, goToSide, reopenTab, stepTab, stripOf, turnRightSide, useTabs, type TabSide } from "../state/tabs";
import { goToWorkspace, stepWorkspace, useWorkspaces } from "../state/workspaces";
import { typeToChat } from "./typeToChat";

export { IS_MAC };

const inWorkspace = (act: (workspaceId: string) => void) => () => {
  const { activeId } = useWorkspaces.getState();
  if (activeId) act(activeId);
};

/** On the side the person used last. */
const inSide = (act: (workspaceId: string, side: TabSide) => void) => inWorkspace((id) => act(id, useTabs.getState().side));
const next = inSide((id, side) => stepTab(id, side, 1));
const before = inSide((id, side) => stepTab(id, side, -1));

/** The side an element is on. A page is over its side, and not in it. */
function sideAt(element: Element): TabSide | null {
  const side = element.closest<HTMLElement>(".win-main, .win-panel, .pg");
  return side && (side.matches(".win-panel") || side.dataset.side === "right" ? "right" : "middle");
}
/** The find bar on the side the person used last, whatever it looks in. */
const barInUse = () => (settingsOpen() ? undefined : stepOf((bar) => sideAt(bar) === useTabs.getState().side));

/** The app's: out of them, or into them from wherever one is. */
function turnSettings() {
  const there = overIs("app");
  if (settingsOpen() && !leaveSettings()) return;
  if (!there) openSettings();
}

export type Command = LiveCommand & {
  run: () => void;
  /** Whether it is there now. One that is not leaves its keys alone. */
  when?: () => boolean;
  /** What it does over Settings, where the tabs are out of sight: it is of the whole window, or it waits. The rest goes back to the tabs first. */
  settings?: "window" | "waits";
};

/** What the shell answers whatever has focus. The ids are the old window's, which people's own bindings name; one may have two keys. */
const COMMANDS: Command[] = [
  { id: "toggle-sidebar", keys: "Mod+B", repeat: false, settings: "window", run: () => toggleSidebar(matches(NARROW)) },
  { id: "toggle-explorer", keys: { key: "b", mod: true, alt: true }, repeat: false, settings: "waits", run: turnRightSide },
  { id: "open-palette", keys: "Mod+K", repeat: false, settings: "window", run: openPalette },
  { id: "open-settings", keys: "Mod+,", repeat: false, settings: "window", run: turnSettings },
  { id: "new-session", keys: "Mod+N", repeat: false, run: inWorkspace(newSession) },
  { id: "open-launcher", keys: "Mod+T", repeat: false, run: inSide(goToNewTab) },
  { id: "close", keys: "Mod+W", repeat: false, run: inSide((id, side) => closeTab(id, side, stripOf(useTabs.getState(), id, side).active)) },
  { id: "reopen-tab", keys: "Mod+Shift+T", repeat: false, run: inWorkspace(reopenTab) },
  { id: "open-workspace", keys: "Mod+O", repeat: false, when: canMakeWorkspace, run: openNewWorkspace },
  // In a chat. A page of the browser has its own (pageKeys.ts), a terminal and a file too.
  { id: "find", keys: "Mod+F", repeat: false, when: () => chatInUse() !== null, run: () => askFind(chatInUse()) },
  // What was said in every chat, and what files say.
  { id: "search", keys: "Mod+Shift+F", repeat: false, run: inWorkspace((id) => openSearch(id)) },
  { id: "find-next", keys: "Mod+G", repeat: true, when: () => barInUse() !== undefined, run: () => barInUse()?.(1) },
  { id: "find-prev", keys: "Mod+Shift+G", repeat: true, when: () => barInUse() !== undefined, run: () => barInUse()?.(-1) },
  { id: "next-tab", keys: { key: "]", mod: true, shift: true }, repeat: true, settings: "waits", run: next },
  { id: "prev-tab", keys: { key: "[", mod: true, shift: true }, repeat: true, settings: "waits", run: before },
  // The Control key on a Mac too, as in every browser.
  { id: "next-tab", keys: "Ctrl+Tab", repeat: true, settings: "waits", run: next },
  { id: "prev-tab", keys: "Ctrl+Shift+Tab", repeat: true, settings: "waits", run: before },
  { id: "next-workspace", keys: { key: "]", mod: true, alt: true }, repeat: false, run: () => stepWorkspace(1) },
  { id: "prev-workspace", keys: { key: "[", mod: true, alt: true }, repeat: false, run: () => stepWorkspace(-1) },
  ...Array.from({ length: 9 }, (_, at) => ({
    id: `workspace-${at + 1}`,
    keys: `Mod+${at + 1}`,
    repeat: false,
    run: () => goToWorkspace(at),
  })),
];

/** Some are only a part's own, and come with it (pageKeys.ts). */
export const addCommands = (more: readonly Command[]) => void COMMANDS.push(...more);
export const commandsNow = () => COMMANDS.filter(({ when }) => !when || when());

/** The command that key press is, if any, and whether it runs: held down, only some repeat. */
export function commandOf({ key, code, metaKey: meta, ctrlKey: ctrl, altKey: alt, shiftKey: shift, repeat }: KeyboardEvent, isMac = IS_MAC) {
  return resolveForward({ type: "keyDown", key, code, meta, ctrl, alt, shift, isAutoRepeat: repeat }, commandsNow(), isMac);
}

/** What a command's keys do: behind a dialog that takes the whole window nothing runs, and what closes a tab closes the dialog. */
export function answerTo(hit: { id: string; run: boolean }, inDialog: boolean): "run" | "leave" | "nothing" {
  if (!hit.run) return "nothing";
  if (!inDialog) return "run";
  return hit.id === "close" ? "leave" : "nothing";
}

const openDialog = () => document.querySelector<HTMLElement>("[aria-modal=true][data-open]");

/** Out of the dialog. With what it asks on screen, asked again it goes, as a tab does. */
function leaveDialog(dialog: HTMLElement) {
  const discard = dialog.querySelector<HTMLElement>("[data-discards]");
  if (discard) discard.click();
  else escapeFrom(dialog);
}

/** Presses Escape in the dialog, so whatever is open in it, or it itself, does what it does with that key. */
function escapeFrom(dialog: HTMLElement) {
  const at = dialog.contains(document.activeElement) ? document.activeElement! : dialog;
  at.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
}

function run(id: string) {
  const command = commandsNow().find((one) => one.id === id);
  if (!command) return;
  if (settingsOpen() && command.settings !== "window") {
    // What closes a tab closes what is over it.
    if (command.settings === "waits" || id === "close") return void (id === "close" && leaveSettings());
    if (!leaveSettings()) return;
  }
  command.run();
}

/** Runs what was pressed. A dialog that is open has a say. */
export function answer(hit: { id: string; run: boolean }) {
  const dialog = openDialog();
  const does = answerTo(hit, dialog !== null);
  if (does === "run") run(hit.id);
  if (does === "leave" && dialog) leaveDialog(dialog);
}

export function useShortcuts() {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      // A menu or popover that is open takes its own Escape first.
      if (event.key === "Escape" && !event.defaultPrevented && !openDialog()) return closeOver();
      const hit = commandOf(event);
      if (!hit) return typeToChat(event, IS_MAC, (field) => sideAt(field) === useTabs.getState().side);
      event.preventDefault();
      answer(hit);
    };
    // A press or the focus inside a side is the person going to it.
    const go = ({ target }: Event) => {
      const side = target instanceof Element && sideAt(target);
      if (side) goToSide(side);
    };
    // The keys may still be on the other side, when the right one was shown: going on writing there is going back to it.
    const write = (event: KeyboardEvent) => {
      if (!MODIFIER_KEYS.has(event.key) && !commandOf(event)) go(event);
    };
    // Before a terminal, which keeps its own.
    document.addEventListener("keydown", write, true);
    document.addEventListener("keydown", press);
    document.addEventListener("pointerdown", go, true);
    document.addEventListener("focusin", go);
    return () => {
      document.removeEventListener("keydown", write, true);
      document.removeEventListener("keydown", press);
      document.removeEventListener("pointerdown", go, true);
      document.removeEventListener("focusin", go);
    };
  }, []);
}
