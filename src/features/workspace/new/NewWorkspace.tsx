import { Suspense, useEffect, useState } from "react";
import { ahead, useAhead } from "../../../kit/ahead";
import { useSettings } from "../../../state/settings";

const page = ahead(() => import("./NewWorkspacePage"));

/** As long as the page takes to go (new.css). */
const LEAVE_MS = 220;

/** The page a workspace is made in, over the window's middle and right side. It fades from over the one that was made. */
export function NewWorkspace() {
  const open = useSettings((state) => state.open && state.of === "new");
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  useAhead(page);
  useEffect(() => {
    if (open || !seen) return;
    const gone = setTimeout(() => setSeen(false), LEAVE_MS);
    return () => clearTimeout(gone);
  }, [open, seen]);
  return (
    seen && (
      <Suspense>
        <page.Part leaving={!open} />
      </Suspense>
    )
  );
}
