import type { ReactNode } from "react";
import { useLogoGround } from "./logoGround";
import { sayLost, useHasLogo } from "./lostLogos";

/** One of black ink is lost in the dark, and one of white ink in the light: there it has its own small ground. */
const GROUNDS = { light: "dark:bg-[#fff] dark:p-px", dark: "bg-[#1c1c1d] p-px dark:bg-transparent dark:p-0" };

/** An app's logo, as its maker draws it. While there is none, `none`, or its first letter. */
export function Logo({ name, image, size, none }: { name: string; image: string | null; size: number; none?: ReactNode }) {
  const has = useHasLogo();
  const shown = has(image) ? image : null;
  const ground = useLogoGround(shown);
  if (shown)
    return <img src={shown} alt="" draggable={false} width={size} height={size} data-ground={ground ?? undefined} onError={() => sayLost(shown)} className={`rounded-r1 object-contain ${ground ? GROUNDS[ground] : ""}`} style={{ width: size, height: size }} />;
  if (none) return none;
  return (
    <span aria-hidden style={{ width: size, height: size }} className="grid place-items-center text-label font-medium">
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
