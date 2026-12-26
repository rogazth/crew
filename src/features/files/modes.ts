import { create } from "zustand";
import { extOf, kindOf } from "../../lib/library";

export type Mode = "read" | "edit";

/** How each file that also reads as a page is shown, once the person said. */
export const useModes = create<Record<string, Mode>>()(() => ({}));
export const setMode = (key: string, mode: Mode) => useModes.setState({ [key]: mode });

/** What a file reads as, besides its own text. */
export function readsAs(name: string): "page" | "table" | "picture" | null {
  const kind = kindOf(name);
  if (kind === "picture") return "picture";
  if (kind === "table") return "table";
  return kind === "text" && extOf(name) !== "txt" ? "page" : null;
}
