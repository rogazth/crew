import { findIn } from "../../state/chatFind";
import { openFolder } from "../../state/libraryPlace";
import { goFromProfile, talkTo } from "../../state/profiles";
import { goBack, goInside, subviewOf, useSubviews } from "../../state/subviews";
import { openOver } from "../../state/settings";
import { openPlace, type Place } from "../../state/tabs";
import { activateWorkspace } from "../../state/workspaces";

/** Opens a place at what is a bot's. What was typed there and not saved is asked about first. */
function goTo(workspaceId: string, place: Place, open: () => void) {
  goFromProfile(() => {
    if (subviewOf(useSubviews.getState(), workspaceId, place).edit) goBack(workspaceId, place);
    else open();
    openPlace(workspaceId, place);
  });
}

export const goToChat = (workspaceId: string, sessionId: string) => goFromProfile(() => talkTo(workspaceId, sessionId));
export const goToFind = (workspaceId: string, sessionId: string) => goFromProfile(() => findIn(workspaceId, sessionId));
export const goToLibrary = (workspaceId: string, sessionId: string) => goTo(workspaceId, "library", () => openFolder(workspaceId, sessionId));
/** The place lists those of everyone: the only one a bot has is opened itself. */
export const goToRoutines = (workspaceId: string, ids: readonly string[]) =>
  goTo(workspaceId, "routines", () => (ids.length === 1 ? goInside(workspaceId, "routines", ids[0]!) : goBack(workspaceId, "routines")));
/** They are its workspace's, for all in it. */
export const goToConnectors = (workspaceId: string, envId: string) =>
  goFromProfile(() => {
    activateWorkspace(workspaceId);
    openOver("workspace", { section: "connectors", envId });
  });
