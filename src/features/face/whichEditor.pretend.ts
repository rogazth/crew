import { create } from "zustand";
import { useMedia } from "../../kit/useMedia";
import { PHONE } from "../../lib/media";
import { PRETENDS } from "../../lib/pretend";

/** The two editors of a face there are to choose from: all of it at once in a card, or a page of the dialog, part by part. */
export type Editor = "a" | "b";

export const useEditors = create<{ which: Editor }>()(() => ({ which: "a" }));

/** On a phone it is the card, which is a drawer there. */
export function useEditor(): Editor {
  const which = useEditors((state) => state.which);
  const phone = useMedia(PHONE);
  return PRETENDS && !phone ? which : "a";
}
