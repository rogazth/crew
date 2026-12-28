import type { Theme } from "@glideapps/glide-data-grid";
import { useSyncExternalStore } from "react";

const DARK = matchMedia("(prefers-color-scheme: dark)");
const hear = (listener: () => void) => {
  DARK.addEventListener("change", listener);
  return () => DARK.removeEventListener("change", listener);
};

/** The window's tokens, for what is drawn on a canvas and can't read them: one for the light window and one for the dark. */
const looks = new Map<boolean, Partial<Theme>>();

export function useSheetLook(): Partial<Theme> {
  const dark = useSyncExternalStore(hear, () => DARK.matches);
  const held = looks.get(dark);
  if (held) return held;
  const styles = getComputedStyle(document.documentElement);
  const token = (name: string) => styles.getPropertyValue(`--${name}`).trim();
  const ground = token("sheet");
  const look: Partial<Theme> = {
    accentColor: token("info"),
    accentFg: "#fff",
    accentLight: token("select-idle"),
    textDark: token("t1"),
    textMedium: token("t2"),
    textLight: token("t3"),
    textHeader: token("t3"),
    textHeaderSelected: token("t1"),
    bgCell: ground,
    bgCellMedium: ground,
    bgHeader: ground,
    bgHeaderHasFocus: token("on"),
    bgHeaderHovered: token("hover"),
    borderColor: token("line"),
    horizontalBorderColor: token("line"),
    headerBottomBorderColor: token("edge"),
    linkColor: token("info"),
    resizeIndicatorColor: token("info"),
    cellHorizontalPadding: 8,
    cellVerticalPadding: 4,
    headerFontStyle: "500 12px",
    baseFontStyle: "13px",
    markerFontStyle: "12px",
    editorFontSize: "13px",
    lineHeight: 1.4,
    fontFamily: token("font"),
  };
  looks.set(dark, look);
  return look;
}
