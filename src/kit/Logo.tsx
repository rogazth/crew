import { useState } from "react";
import { useLogoGround } from "./logoGround";

/** One of black ink is lost in the dark, and one of white ink in the light: there it has its own small ground. */
const GROUNDS = { light: "dark:bg-[#fff] dark:p-px", dark: "bg-[#1c1c1d] p-px dark:bg-transparent dark:p-0" };

/** An app's logo, as its maker draws it, or its first letter while there is none. */
export function Logo({ name, image, size }: { name: string; image: string | null; size: number }) {
  const [failed, setFailed] = useState<string | null>(null);
  const shown = image !== failed ? image : null;
  const ground = useLogoGround(shown);
  if (shown)
    return <img src={shown} alt="" draggable={false} width={size} height={size} data-ground={ground ?? undefined} onError={() => setFailed(shown)} className={`rounded-r1 object-contain ${ground ? GROUNDS[ground] : ""}`} style={{ width: size, height: size }} />;
  return (
    <span aria-hidden style={{ width: size, height: size }} className="grid place-items-center text-label font-medium">
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
