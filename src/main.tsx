import "./lib/idle";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { installWindowTrace } from "./lib/trace";
import { startScrollbars } from "./kit/scrollbars";
import { startTabbed } from "./kit/tabbed";
import { PageOver } from "./kit/PageOver";
import { Tip } from "./kit/Tip";
import { MarkdownDiagrams } from "./kit/markdownDiagrams";
import { startFileDrag } from "./shell/fileDrag";
import { PicturesOver } from "./shell/Guard";
import { startFloating } from "./shell/floating";
import { startPhone } from "./shell/phone/start";
import { Shell } from "./shell/Shell";
import { startBrowserForAgents } from "./state/browserForAgents";
import { startColorMode } from "./state/colorMode";
import { startFaces } from "./state/faces";
import { startFileEdits } from "./state/fileEdits";
import { startFileRoots } from "./state/fileRoots";
import { startFront } from "./state/front";
import { startLinks } from "./state/linkRoute";
import { startMachines } from "./state/machines";
import { startNewSessions } from "./state/newSessions";
import { startPretending } from "./state/pretending";
import { startRecents } from "./state/recents";
import { startSessions } from "./state/sessions";
import { startSubviews } from "./state/subviews";
import { startTabs } from "./state/tabs";
import { startTerminalClosing } from "./state/terminalClosing";
import { startTerminals } from "./state/terminals";
import { startUpdates } from "./state/update";
import { viewDiagram } from "./state/viewer";
import { startWorkspaces } from "./state/workspaces";
import "./styles/index.css";

installWindowTrace();
startPretending();
startColorMode();
startFront();
startPhone();
startScrollbars();
startTabbed();
startFloating(document.getElementById("root")!);
startMachines();
startTabs();
startSubviews();
startLinks();
startFileEdits();
startFileRoots();
startTerminals();
startTerminalClosing();
startRecents();
startSessions();
startNewSessions();
startFaces();
startWorkspaces();
startFileDrag();
startBrowserForAgents();
startUpdates();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MarkdownDiagrams value={viewDiagram}>
      <Shell />
    </MarkdownDiagrams>
    <PicturesOver />
    <Tip />
    <PageOver />
  </StrictMode>,
);
