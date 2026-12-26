import { useState } from "react";
import { Button } from "./Button";
import { IconButton } from "./IconButton";

/** Opens a file with another app. `open` answers why it could not, or nothing. `small`: with no words, where there are other things to do. */
export function OpenOut({ open, small = false }: { open: () => Promise<string>; small?: boolean }) {
  const [problem, setProblem] = useState<string | null>(null);
  const press = async () => setProblem((await open()) || null);
  if (small) return <IconButton icon="external" label={problem ? "Could not open it" : "Open with another app"} onClick={press} />;
  return (
    <Button small icon="external" title={problem ?? undefined} onClick={press}>
      {problem ? "Could not open it" : "Open with another app"}
    </Button>
  );
}
