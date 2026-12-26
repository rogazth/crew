import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { installWindowTrace } from "./lib/trace";
import { startScrollbars } from "./kit/scrollbars";
import { PicturesOver } from "./shell/Guard";
import { Shell } from "./shell/Shell";
import { startBrowserForAgents } from "./state/browserForAgents";
import { startColorMode } from "./state/colorMode";
import { startFaces } from "./state/faces";
import { startFileEdits } from "./state/fileEdits";
import { startFileRoots } from "./state/fileRoots";
import { startFront } from "./state/front";
import { startLinks } from "./state/linkRoute";
import { startMachines } from "./state/machines";
import { startNewBots } from "./state/newBots";
import { startNewSessions } from "./state/newSessions";
import { startProfiles } from "./state/profiles";
import { startRecents } from "./state/recents";
import { startSessions } from "./state/sessions";
import { startSubviews } from "./state/subviews";
import { startTabs } from "./state/tabs";
import { startTerminalClosing } from "./state/terminalClosing";
import { startTerminals } from "./state/terminals";
import { startWorkspaces } from "./state/workspaces";
import "./styles/index.css";

installWindowTrace();
startColorMode();
startFront();
startScrollbars();
startMachines();
startTabs();
startSubviews();
startProfiles();
startLinks();
startFileEdits();
startFileRoots();
startTerminals();
startTerminalClosing();
startRecents();
startSessions();
startNewSessions();
startNewBots();
startFaces();
startWorkspaces();
startBrowserForAgents();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Shell />
    <PicturesOver />
  </StrictMode>,
);
