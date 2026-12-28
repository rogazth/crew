import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { onScreen } from "../../../kit/onScreen";
import { BLUE, disc, GREEN, ORANGE, PALE, puff, VIOLET, YELLOW } from "./shapes";
import { Shine, Solid } from "./Solid";
import "./drawing.css";

type PieceProps = { /** Where its middle is. */ at: readonly [number, number]; /** How long it takes to rise. */ secs: number; turn?: number; rise?: number; children: ReactNode };

/** What moves by itself, at a pace of its own. */
const Piece = ({ at: [x, y], secs, turn = 3, rise = 5, children }: PieceProps) => (
  <span className="drawing-piece" style={{ left: x, top: y, "--secs": `${secs}s`, "--turn": `${turn}deg`, "--rise": `${rise}px` } as CSSProperties}>
    <svg width="2" height="2" viewBox="-1 -1 2 2">
      {children}
    </svg>
  </span>
);

const SPARK = "M0-9Q2-2 9 0Q2 2 0 9Q-2 2-9 0Q-2-2 0-9Z";
const Spark = ({ at, size = 1, tilt = 12, secs }: { at: readonly [number, number]; size?: number; tilt?: number; secs: number }) => (
  <Piece at={at} secs={secs} turn={14} rise={4}>
    <g transform={`scale(${size})`}>
      <Solid d={SPARK} paint={YELLOW} tilt={tilt} deep={2} fat={5} />
    </g>
  </Piece>
);
const Dot = ({ at, paint, secs }: { at: readonly [number, number]; paint: typeof BLUE; secs: number }) => (
  <Piece at={at} secs={secs} turn={0} rise={6}>
    <Solid d={disc(6)} paint={paint} deep={2} />
  </Piece>
);

const BUBBLE = "M-13-13H13A10 10 0 0 1 23-3V1A10 10 0 0 1 13 11H-4L-13 19V11A10 10 0 0 1-23 1V-3A10 10 0 0 1-13-13Z";

/** The computer all of them are about. */
const Laptop = () => (
  <>
    <Solid d={puff(128, 90, 19, 3)} paint={BLUE} tilt={-6}>
      <path d={puff(104, 66, 10, 1.5)} fill={BLUE.edge} />
      <path d={BUBBLE} transform="translate(-16 -2) scale(1.15)" fill="#fff" />
      <Shine d="M-57-18Q-58-36-41-38.5" paint={BLUE} />
    </Solid>
    <Solid d="M-70 0H70" paint={PALE} tilt={-6} at={[5, 53]} fat={18} deep={5}>
      <path d="M-12-5h24" stroke={PALE.edge} strokeWidth="5" strokeLinecap="round" />
      <Shine d="M-69-3h16" paint={PALE} wide={3} />
    </Solid>
  </>
);

/** A computer and a phone, with the same chat on both. */
const Devices = () => (
  <>
    <Piece at={[102, 74]} secs={1.7} turn={2}>
      <Laptop />
    </Piece>
    <Piece at={[188, 94]} secs={1.4} turn={4}>
      <Solid d={puff(58, 100, 18, 2)} paint={VIOLET} tilt={9}>
        <path d={puff(42, 78, 10, 1)} fill={VIOLET.edge} />
        <path d={BUBBLE} transform="scale(.66)" fill="#fff" />
        <path d="M-5-31h10" stroke={VIOLET.face} strokeWidth="5" strokeLinecap="round" />
        <Shine d="M-24.5-28Q-25-44-11-45.5" paint={VIOLET} wide={3.5} />
      </Solid>
    </Piece>
    <Spark at={[192, 20]} secs={1.9} />
    <Dot at={[18, 34]} paint={GREEN} secs={1.5} />
  </>
);

const CORD = "M-14 17C-28 34-26 54-46 54S-66 28-88 38";

/** A plug that is out of its socket. */
const Unplugged = () => (
  <>
    <Piece at={[178, 50]} secs={1.9} turn={3}>
      <Solid d={puff(78, 78, 25, 3)} paint={BLUE} tilt={12} deep={5}>
        <path d={disc(26)} fill={BLUE.edge} />
        {/* As the plug comes: side by side they would be two eyes. */}
        <path d="M-6-9.5h12M-6 9.5h12" transform="rotate(-52)" stroke="#0f4aa8" strokeWidth="8" strokeLinecap="round" />
        <Shine d="M-32-13Q-32-30-16-32" paint={BLUE} />
      </Solid>
    </Piece>
    <Piece at={[94, 94]} secs={1.5} turn={4}>
      <path d={CORD} transform="translate(0 4)" fill="none" stroke={ORANGE.edge} strokeWidth="11" strokeLinecap="round" />
      <path d={CORD} fill="none" stroke={ORANGE.face} strokeWidth="11" strokeLinecap="round" />
      <Solid d="M-11-40v18M11-40v18" paint={PALE} tilt={48} fat={9} />
      <Solid d="M-22-18H22V-4A22 22 0 0 1-22-4Z" paint={ORANGE} tilt={48} fat={15} deep={5}>
        <Shine d="M-23 0V-9Q-23-17-15-18" paint={ORANGE} />
      </Solid>
    </Piece>
    <Spark at={[108, 26]} secs={1.4} size={0.9} />
    <Dot at={[206, 124]} paint={GREEN} secs={1.7} />
  </>
);

/** A device that is in: it has its tick. */
const Ready = () => (
  <>
    <Piece at={[110, 76]} secs={1.7} turn={2}>
      <Laptop />
    </Piece>
    <Piece at={[174, 96]} secs={1.4} turn={6}>
      <Solid d={disc(33)} paint={GREEN} tilt={8} deep={5}>
        <path d="M-14 1-4.5 10.5 14.5-9" fill="none" stroke="#fff" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
        <Shine d="M-25-7Q-21-20-9-25" paint={GREEN} />
      </Solid>
    </Piece>
    <Spark at={[196, 30]} secs={1.9} />
    <Dot at={[24, 36]} paint={VIOLET} secs={1.5} />
  </>
);

/** The computer that keeps everything wears the crown. */
const Central = () => (
  <>
    <Piece at={[116, 87]} secs={1.8} turn={2} rise={4}>
      <Laptop />
    </Piece>
    <Piece at={[146, 29]} secs={1.4} turn={5}>
      <Solid d="M-28 16-34-12-16 2 0-20 16 2 34-12 28 16Z" paint={YELLOW} tilt={9} fat={11} deep={5}>
        <path d="M-25 13h50" stroke={YELLOW.edge} strokeWidth="5" strokeLinecap="round" opacity=".55" />
        <Shine d="M-32-7-30 3" paint={YELLOW} />
      </Solid>
    </Piece>
    <Spark at={[212, 66]} secs={1.9} size={0.8} />
    <Dot at={[30, 46]} paint={VIOLET} secs={1.5} />
  </>
);

const DRAWINGS = { devices: Devices, unplugged: Unplugged, ready: Ready, central: Central };
export type DrawingName = keyof typeof DRAWINGS;

/** What a moment of Devices is about, as a thing one could hold. It hardly moves, and only while it is seen. `still`: something is over it. */
export function Drawing({ of, still = false }: { of: DrawingName; still?: boolean }) {
  const Of = DRAWINGS[of];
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
      <Of />
    </span>
  );
}
