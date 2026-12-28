import { create } from "zustand";
import { useMedia } from "../../kit/useMedia";
import { PHONE } from "../../lib/media";
import { PRETENDS } from "../../lib/pretend";

/** The two editors of a face there are to choose from: all of it at once in a card, or a page of the dialog, part by part. */
export type Editor = "a" | "b";

/** `pick` is null in a release, which has only the first. */
export const useEditors = create<{ which: Editor; pick: ((which: Editor) => void) | null }>()(() => ({ which: "a", pick: null }));

if (PRETENDS) void import("./whichEditor.pretend").then(({ begin }) => begin());

/** On a phone it is the card, which is a drawer there. */
export function useEditor(): Editor {
  const which = useEditors((state) => state.which);
  const phone = useMedia(PHONE);
  return phone ? "a" : which;
}
