import { matches, PHONE } from "../../lib/media";
import { endPeek, startPeek } from "../../state/frame";
import { goBack, goInside, subviewOf, useSubviews } from "../../state/subviews";
import { activeTab, openPlace, openSession, stripOf, useTabs, type Place, type TabSide } from "../../state/tabs";
import { activateWorkspace } from "../../state/workspaces";

export function goToWorkspace(workspaceId: string) {
  activateWorkspace(workspaceId);
  // On a phone a workspace is its list, and what is opened goes over it.
  if (matches(PHONE)) startPeek(true);
  else endPeek();
}

export function goToChat(workspaceId: string, id: string, side?: TabSide) {
  goToWorkspace(workspaceId);
  openSession(workspaceId, id, side);
}

export function goToPlace(workspaceId: string, place: Place, side?: TabSide) {
  const tab = activeTab(stripOf(useTabs.getState(), workspaceId));
  // Already there, it goes back to where the place starts, as from the sidebar.
  if (tab.kind === "place" && tab.place === place) goBack(workspaceId, place);
  goToWorkspace(workspaceId);
  openPlace(workspaceId, place, side);
}

/** Opens one of a place's own, or its draft. */
export function goToThing(workspaceId: string, place: Place, id: string, side?: TabSide) {
  const view = subviewOf(useSubviews.getState(), workspaceId, place);
  if (view.id !== id) {
    // Something typed there and not saved is asked about first.
    if (view.edit) goBack(workspaceId, place);
    else goInside(workspaceId, place, id);
  }
  goToWorkspace(workspaceId);
  openPlace(workspaceId, place, side);
}
