import { findIn } from "../../state/chatFind";
import { openFolder } from "../../state/libraryPlace";
import { goFromProfile, talkTo } from "../../state/profiles";
import { goBack, subviewOf, useSubviews } from "../../state/subviews";
import { openPlace } from "../../state/tabs";

export const goToChat = (workspaceId: string, sessionId: string) => goFromProfile(() => talkTo(workspaceId, sessionId));
export const goToFind = (workspaceId: string, sessionId: string) => goFromProfile(() => findIn(workspaceId, sessionId));
/** Its folder in the Library. What was typed there and not saved is asked about first. */
export const goToLibrary = (workspaceId: string, sessionId: string) =>
  goFromProfile(() => {
    if (subviewOf(useSubviews.getState(), workspaceId, "library").edit) goBack(workspaceId, "library");
    else openFolder(workspaceId, sessionId);
    openPlace(workspaceId, "library");
  });
