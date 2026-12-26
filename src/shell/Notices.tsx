import { Suspense, useEffect, useState } from "react";
import { ahead } from "../kit/ahead";

const LOADED = ahead(() => import("./NoticesLoaded"));

/** What the window says by itself. Its code comes once the window has nothing else to do, and what happens from then on is told. */
export function Notices() {
  const [here, setHere] = useState(false);
  useEffect(() => {
    const idle = requestIdleCallback(() => void LOADED.get().then(() => setHere(true), () => {}), { timeout: 2000 });
    return () => cancelIdleCallback(idle);
  }, []);
  return (
    here && (
      <Suspense>
        <LOADED.Part />
      </Suspense>
    )
  );
}
