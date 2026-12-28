import { Bot } from "../features/bot/Bot";
import { NewBot } from "../features/newBot/NewBot";
import { NewRoutine } from "../features/routines/NewRoutine";
import { ChangeCentral } from "../features/settings/machines/ChangeCentral";
import { FOR_WORKSPACE } from "../features/settings/sections";
import { NewWorkspace } from "../features/workspace/new/NewWorkspace";
import { WorkspaceSettings } from "../features/workspace/settings/WorkspaceSettings";
import { closeNewWorkspace, useMaking } from "../features/workspace/new/open";
import { shutCentral, useCentralAsk } from "../state/centralMove";
import { leaveNewBot, useNewBot } from "../state/newBots";
import { discardNewRoutine, useNewRoutine } from "../state/newRoutines";
import { PHONE } from "../lib/media";
import { useMedia } from "../kit/useMedia";
import { shutProfile, useBotOpen } from "../state/profiles";
import { closeSettings, useSettings } from "../state/settings";
import { Over } from "./Guard";

/** What is made, and changed, over the window. */
export function Dialogs() {
  const bot = useNewBot((state) => state.draft !== null);
  const profile = useBotOpen((state) => state.open !== null);
  const settings = useSettings((state) => state.open && state.of === "workspace");
  // There they are pages, as the app's own are (Shell.tsx).
  const phone = useMedia(PHONE);
  const routine = useNewRoutine((state) => state.draft !== null);
  const workspace = useMaking((state) => state.open);
  const central = useCentralAsk((state) => state.open);
  return (
    <>
      <Over what="new-bot" title="Could not show the new bot" open={bot} onClose={leaveNewBot}>
        <NewBot />
      </Over>
      <Over what="bot" title="Could not show this bot" open={profile} onClose={shutProfile}>
        <Bot />
      </Over>
      {!phone && (
        <Over what="workspace-settings" title="Could not show the workspace settings" open={settings} onClose={closeSettings}>
          <WorkspaceSettings shared={FOR_WORKSPACE} />
        </Over>
      )}
      <Over what="new-routine" title="Could not show the new routine" open={routine} onClose={discardNewRoutine}>
        <NewRoutine />
      </Over>
      <Over what="new-workspace" title="Could not show the new workspace" open={workspace} onClose={closeNewWorkspace}>
        <NewWorkspace />
      </Over>
      {/* Over any of them: it may come by itself. */}
      <Over what="main-computer" title="Could not show the main computer" open={central} onClose={shutCentral}>
        <ChangeCentral />
      </Over>
    </>
  );
}
