import { useEffect, useRef } from "react";
import { onScreen } from "../../../kit/onScreen";
import { PRETENDS } from "../../../lib/pretend";
import * as other from "./rendered/Rendered.pretend";
import { Central, Computers, Phone, Ready, Unplugged } from "./Things";
import "./drawing.css";

const DRAWN = { computers: Computers, phone: Phone, unplugged: Unplugged, ready: Ready, central: Central };
export type DrawingName = keyof typeof DRAWN;

/** What a moment of Devices is about, as a thing one could hold. It hardly moves, and only while it is seen. `still`: something is over it. */
export function Drawing({ of, still = false }: { of: DrawingName; still?: boolean }) {
  const Drawn = DRAWN[of];
  const all = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const drawn = all.current!;
    if (still) return;
    return onScreen(drawn, () => {
      drawn.dataset.moves = "";
      return () => delete drawn.dataset.moves;
    });
  }, [still]);
  return (
    <span ref={all} aria-hidden className="drawing">
      {PRETENDS ? <other.Rendered of={of} /> : <Drawn />}
    </span>
  );
}
