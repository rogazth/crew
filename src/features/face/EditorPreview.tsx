import { Segmented } from "../../kit/Segmented";
import { useMedia } from "../../kit/useMedia";
import { PHONE } from "../../lib/media";
import { PRETENDS } from "../../lib/pretend";
import { useEditors, type Editor } from "./whichEditor.pretend";

// eslint-disable-next-line no-restricted-syntax -- asked for by the person: the one control that says it, and only while the window is developed.
const NAME = "Preview";
const EDITORS: { id: Editor; label: string }[] = [
  { id: "a", label: "A" },
  { id: "b", label: "B" },
];

/** To go from one editor of a face to the other with the face as it is. Only while the window is developed, and not on a phone. Once one is chosen,
 *  this goes, with whichEditor.pretend.ts and the other: FaceCard or FacePage. */
export function EditorPreview() {
  const which = useEditors((state) => state.which);
  const phone = useMedia(PHONE);
  return (
    PRETENDS &&
    !phone && (
      <div className="flex items-center justify-between border-t border-line pt-2 pl-1 text-label text-t3">
        {NAME}
        <Segmented label={NAME} options={EDITORS} value={which} onChange={(next) => useEditors.setState({ which: next })} />
      </div>
    )
  );
}
