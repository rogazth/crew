import type { NotificationTarget } from "../lib/notify";
import { isMoving } from "./centralMove";
import { closeOver, endPeek } from "./frame";
import { goFromProfile } from "./profiles";
import { leaveSettings, settingsOpen } from "./settings";
import { goBack, goInside, subviewOf, useSubviews } from "./subviews";
import { openPlace, openSession, useTabs } from "./tabs";
import { activateWorkspace } from "./workspaces";

const watchers = new Set<() => void>();
/** Hears that something is about to open from a notice, and so from none of what is on screen. */
export const onNews = (hear: () => void) => void watchers.add(hear);

/** Opens what a notice is about: where it is open already, or beside the tab that is open. */
export function goToNews(target: NotificationTarget) {
  if (isMoving()) return;
  // Over the window, what is typed and not saved is asked about first.
  if (!settingsOpen() || leaveSettings()) goFromProfile(() => goTo(target));
}

function goTo(target: NotificationTarget) {
  const { workspaceId } = target;
  for (const hear of watchers) hear();
  activateWorkspace(workspaceId);
  if ("sessionId" in target) openSession(workspaceId, target.sessionId);
  else {
    const view = subviewOf(useSubviews.getState(), workspaceId, "services");
    // Something typed there and not saved is asked about first.
    if (view.id !== target.serviceId) {
      if (view.edit) goBack(workspaceId, "services");
      else goInside(workspaceId, "services", target.serviceId);
    }
    openPlace(workspaceId, "services");
  }
  // What lies over the middle would hide it.
  if (useTabs.getState().side === "middle") closeOver();
  else endPeek();
}
