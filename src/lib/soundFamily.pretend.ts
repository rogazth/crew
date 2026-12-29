import { create } from "zustand";
import type { NoticeKind } from "./noticePrefs";
import { trySounds } from "./sounds";

/** The families of sounds there are to choose from, `now` being the ones of a release. The others are cut from real recordings in the public domain (SOURCES.md
 *  beside them). The news is told by the rhythm, the same in all: only what is hit changes. */
export const FAMILIES = [
  { value: "now", label: "Now" },
  { value: "thock", label: "Thock" },
  { value: "creamy", label: "Creamy" },
  { value: "clicky", label: "Clicky" },
  { value: "stones", label: "Stones" },
  { value: "lighter", label: "Lighter" },
] as const;
export type Family = (typeof FAMILIES)[number]["value"];

/** The file of each kind of news, in all of them. Connection has no sound of its own. */
const CUES: Partial<Record<NoticeKind, string>> = { "needs-input": "question", approval: "permission", done: "done", error: "failed", process: "down", bell: "bell" };

const FILES = import.meta.glob<string>("../assets/sounds/families/*/*.wav", { eager: true, query: "?url&no-inline", import: "default" });
/** They are tried for days, so it is still the same one when the window is loaded again. */
const KEPT = "crew:pretend-sounds";

export const useSoundFamily = create<{ family: Family }>()(() => ({ family: "now" }));

export function chooseFamily(family: Family) {
  localStorage.setItem(KEPT, family);
  apply(family);
}

function apply(family: Family) {
  trySounds(family === "now" ? null : Object.fromEntries(Object.entries(CUES).map(([news, cue]) => [news, FILES[`../assets/sounds/families/${family}/${cue}.wav`]])));
  useSoundFamily.setState({ family });
}

export function begin() {
  const kept = localStorage.getItem(KEPT);
  apply(FAMILIES.find(({ value }) => value === kept)?.value ?? "now");
}
