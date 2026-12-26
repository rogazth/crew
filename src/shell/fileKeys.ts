import { fileInUse, type FileControls } from "../state/fileControls";
import { openFiles } from "../state/fileTabs";
import { activeTab, stripOf, useTabs } from "../state/tabs";
import { useWorkspaces } from "../state/workspaces";
import { addCommands, type Command } from "./shortcuts";

const inFront = () => {
  const { activeId } = useWorkspaces.getState();
  return activeId ? activeTab(stripOf(useTabs.getState(), activeId)) : null;
};
const inFile = (act: keyof FileControls) => () => fileInUse()?.[act]();

/** What the keys do in the file that is open on the side the person used last. */
const KEYS: Omit<Command, "when">[] = [
  { id: "save-file", keys: "Mod+S", repeat: false, run: inFile("save") },
  { id: "find-in-file", keys: "Mod+F", repeat: false, run: inFile("find") },
  { id: "replace-in-file", keys: { key: "f", mod: true, alt: true }, repeat: false, run: inFile("replace") },
  // The Control key on a Mac too, as in every editor.
  { id: "go-to-line", keys: "Ctrl+G", repeat: false, run: inFile("goToLine") },
];

addCommands([
  ...KEYS.map((command) => ({ ...command, when: () => fileInUse() !== null })),
  {
    id: "open-files",
    keys: "Mod+P",
    repeat: false,
    // A page prints with it, as in every browser.
    when: () => inFront()?.kind !== "browser",
    run: () => {
      const { activeId } = useWorkspaces.getState();
      if (activeId) openFiles(activeId);
    },
  },
]);
