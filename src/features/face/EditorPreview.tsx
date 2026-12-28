import { LookCorner } from "../../kit/LookCorner";
import type { Option } from "../../kit/Select";
import { useMedia } from "../../kit/useMedia";
import { PHONE } from "../../lib/media";
import { useEditors, type Editor } from "./whichEditor";

const EDITORS: Option<Editor>[] = [
  { value: "a", label: "A" },
  { value: "b", label: "B" },
];

/** To go from one editor of a face to the other while it is open, with the face as it is. Only while the window is developed, and not on a phone. Once
 *  one is chosen, this goes, with whichEditor.ts, whichEditor.pretend.ts and the other: FaceCard or FacePage. */
export function EditorPreview({ open }: { open: boolean }) {
  const { which, pick } = useEditors();
  const phone = useMedia(PHONE);
  return pick && open && !phone && <LookCorner options={EDITORS} value={which} className="w-20" onChange={pick} />;
}
