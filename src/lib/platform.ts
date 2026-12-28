/** The machine the window is on is a Mac: its keys are others, and it has a Dock. */
export const IS_MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
