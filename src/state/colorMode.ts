import { create } from "zustand";
import { COLOR_MODES, DEFAULT_COLOR_MODE, parseColorMode, type ColorMode } from "../lib/colorMode";
import { colorModeHost } from "../lib/host";

export { COLOR_MODES };

/** Electron main keeps the mode, so the window opens in it, and the page follows it as the system's. Null in a plain browser. */
export const useColorMode = create<{ mode: ColorMode | null }>()(() => ({ mode: colorModeHost() ? DEFAULT_COLOR_MODE : null }));

export function startColorMode() {
  void colorModeHost()
    ?.get()
    .then((raw) => useColorMode.setState({ mode: parseColorMode(raw) }))
    .catch(() => {});
}

export function setColorMode(mode: ColorMode) {
  useColorMode.setState({ mode });
  void colorModeHost()?.set(mode).catch(() => {});
}
