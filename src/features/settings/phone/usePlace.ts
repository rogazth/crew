import { useEffect, useRef, useState } from "react";

/** How the code's place is: with nothing said yet, waiting, with the code coming into it, and with the code. `soon`: it came before anything was said. */
export type Place = "still" | "waits" | "comes" | "there" | "soon";

/** With all in order it takes a tenth of a second: what comes and goes in that is only a flash. */
const NOTICED = 400;
/** What was said stays long enough to be read. */
const STAYS = 800;
/** As long as code.css takes. */
export const COMES = 440;

/** `known`: it is known to take a while. */
export function usePlace(ready: boolean, known: boolean): Place {
  const [place, setPlace] = useState<Place>(ready ? "soon" : "still");
  const since = useRef(0);
  if (!ready && (place === "comes" || place === "there" || place === "soon")) setPlace("still");
  else if (place === "still" && ready) setPlace("soon");
  else if (place === "still" && known) setPlace("waits");

  useEffect(() => {
    if (place === "waits") since.current = Date.now();
  }, [place]);
  useEffect(() => {
    const next = after(place, ready);
    if (!next) return;
    const stayed = place === "waits" ? Date.now() - since.current : 0;
    const timer = setTimeout(() => setPlace(next), Math.max(0, LASTS[place] - stayed));
    return () => clearTimeout(timer);
  }, [place, ready]);
  return place;
}

/** How long each one is there. */
const LASTS: Record<Place, number> = { still: NOTICED, waits: STAYS, comes: COMES, there: 0, soon: 0 };

/** What comes after it by itself. */
function after(place: Place, ready: boolean): Place | null {
  if (place === "still") return "waits";
  if (place === "waits" && ready) return matchMedia("(prefers-reduced-motion: reduce)").matches ? "there" : "comes";
  return place === "comes" ? "there" : null;
}
