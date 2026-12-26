import { closeSettings, openOver, overIs, useSettings } from "../../../state/settings";

/* A workspace is made over the window, as Settings are open. On its own, so what opens it does not load it. */

export const openNewWorkspace = () => openOver("new");
export const isMaking = () => overIs("new");
export const closeNewWorkspace = () => void (isMaking() && closeSettings());

/** Hears each time it opens. */
export const onOpened = (hear: () => void) =>
  useSettings.subscribe((now, before) => {
    if (now.open && now.of === "new" && !(before.open && before.of === "new")) hear();
  });
