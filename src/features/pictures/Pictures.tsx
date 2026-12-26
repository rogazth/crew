import { Suspense } from "react";
import { ahead, useAhead } from "../../kit/ahead";
import { useViewer } from "../../state/viewer";

const VIEWER = ahead(() => import("./PictureViewer"));

/** The viewer of pictures, over the whole window. Its code comes once the window has nothing else to do. */
export function Pictures() {
  const open = useViewer((state) => state.open);
  useAhead(VIEWER);
  if (!open) return null;
  return (
    <Suspense>
      <VIEWER.Part open={open} />
    </Suspense>
  );
}
