import type { CSSProperties, ReactNode } from "react";
import type { DrawingName } from "../Drawing";
import "./front.css";

/** Its left and upper edges, how wide it is and how high. */
type Box = readonly [number, number, number, number];
type Colour = "slate" | "pale" | "deep" | "blue" | "orange" | "rust" | "amber" | "green" | "paper" | "ink" | "lamp" | "line" | "title" | "hole";
type LayerProps = { of: Colour; box: Box; /** Its corners: all, or as CSS has them. */ round?: number | string; /** It is in front of what is under it. */ over?: boolean; /** Nothing of what is in it is seen out of it. */ cuts?: boolean; children?: ReactNode };

/** One of what a drawing is made of, straight from the front, over the ones before. */
const Layer = ({ of, box: [left, top, width, height], round = 999, over, cuts, children }: LayerProps) => (
  <span className="layer" data-of={of} data-over={over ? "" : undefined} style={{ left, top, width, height, borderRadius: round, overflow: cuts ? "hidden" : undefined }}>
    {children}
  </span>
);

/** What goes a little, now and then, and comes back. */
const Goes = ({ by: [x, y], children }: { by: readonly [number, number]; children: ReactNode }) => (
  <span data-goes="" className="absolute top-0 left-0 block" style={{ "--by": `${x}px ${y}px` } as CSSProperties}>
    {children}
  </span>
);

/** Where all that stands does. */
const FLOOR = 150;
const Floor = ({ from, wide }: { from: number; wide: number }) => <span className="floor" style={{ left: from, top: FLOOR - 4, width: wide }} />;

/** A screen that is a folder: a page comes up from behind its front, `pocket` high. */
const Screen = ({ box: [x, y, wide, high], round, pocket, page: [inset, top], lines }: { box: Box; round: number; pocket: number; /** How far the page is from its sides, and from its top. */ page: readonly [number, number]; lines: readonly number[] }) => (
  <Layer of="deep" box={[x, y, wide, high]} round={round} cuts>
    <Goes by={[0, -5]}>
      <Layer of="paper" box={[inset, top, wide - inset * 2, high - top - round]} round="7px 7px 0 0" over>
        {lines.map((long, nth) => (
          <Layer key={nth} of={nth === 0 ? "title" : "line"} box={[10, 11 + nth * 11, long, 5]} />
        ))}
      </Layer>
    </Goes>
    <Layer of="blue" box={[0, high - pocket, wide, pocket]} round={`8px 8px ${round}px ${round}px`} over />
  </Layer>
);

const Laptop = ({ from, wide, high }: { from: number; /** Its base, which is wider than its lid. */ wide: number; /** Its lid. */ high: number }) => {
  const side = wide * 0.085;
  const lid = wide - side * 2;
  const top = FLOOR - 13 - high;
  return (
    <>
      <Floor from={from + 6} wide={wide - 12} />
      <Layer of="slate" box={[from + side, top, lid, high + 3]} round="13px 13px 4px 4px" />
      <Screen box={[from + side + 7, top + 7, lid - 14, high - 13]} round={7} pocket={high * 0.36} page={[lid * 0.16, high * 0.14]} lines={[lid * 0.24, lid * 0.42]} />
      <Layer of="pale" box={[from, FLOOR - 13, wide, 13]} round="3px 3px 11px 11px">
        <Layer of="title" box={[wide / 2 - 17, 0, 34, 5]} round="0 0 5px 5px" />
      </Layer>
    </>
  );
};

const Server = ({ from, wide, high }: { from: number; wide: number; high: number }) => {
  const bay = (high - 14 - 10) / 3;
  return (
    <>
      <Floor from={from + 5} wide={wide - 10} />
      <Layer of="slate" box={[from, FLOOR - high, wide, high]} round={12}>
        {[0, 1, 2].map((nth) => (
          <Layer key={nth} of="pale" box={[7, 7 + nth * (bay + 5), wide - 14, bay]} round={6}>
            <Layer of="lamp" box={[7, bay / 2 - 4, 8, 8]} />
            <Layer of="ink" box={[21, bay / 2 - 2.5, wide - 14 - 21 - 8, 5]} />
          </Layer>
        ))}
      </Layer>
    </>
  );
};

/** For a banner, whose lower edge cuts it. */
const Phone = () => (
  <>
    <Layer of="slate" box={[107, 10, 98, 196]} round={20} />
    <Screen box={[114, 17, 84, 182]} round={14} pocket={98} page={[11, 34]} lines={[26, 42, 34]} />
    <Layer of="ink" box={[143, 24, 26, 7]} />
  </>
);

const Computers = () => (
  <>
    <Laptop from={2} wide={156} high={94} />
    <Server from={166} wide={68} high={112} />
  </>
);

/** A plug and its socket, one in front of the other, and the plug goes a little further. */
const Unplugged = () => (
  <>
    <Goes by={[-5, 0]}>
      <Layer of="rust" box={[6, 86, 40, 9]} />
      <Layer of="pale" box={[92, 71, 26, 9]} round="0 4px 4px 0" />
      <Layer of="pale" box={[92, 101, 26, 9]} round="0 4px 4px 0" />
      <Layer of="rust" box={[30, 76, 18, 29]} round={7} />
      <Layer of="orange" box={[40, 55, 58, 71]} round="22px 9px 9px 22px" />
    </Goes>
    <Layer of="deep" box={[190, 86, 40, 9]} />
    <Layer of="deep" box={[188, 76, 18, 29]} round={7} />
    <Layer of="blue" box={[138, 55, 58, 71]} round="9px 22px 22px 9px" cuts>
      <Layer of="hole" box={[-4, 16, 28, 9]} round={4} />
      <Layer of="hole" box={[-4, 46, 28, 9]} round={4} />
    </Layer>
  </>
);

/** The machine there is, with what is said of it on its corner. */
const Marked = ({ of, children }: { of: Colour; children: ReactNode }) => (
  <>
    <Laptop from={26} wide={184} high={112} />
    <Layer of={of} box={[166, 98, 48, 48]} over>
      <svg viewBox="-24 -24 48 48" className="absolute inset-0">
        {children}
      </svg>
    </Layer>
  </>
);
const Ready = () => (
  <Marked of="green">
    <path d="M-10.5 .8-3.4 8 10.8-7" fill="none" stroke="#fff" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
  </Marked>
);
const Central = () => (
  <Marked of="amber">
    <path d="M0-13.2 3.88-5.34 12.55-4.08 6.28 2.04 7.75 10.67 0 6.6-7.75 10.67-6.28 2.04-12.55-4.08-3.88-5.34Z" fill="#fff" stroke="#fff" strokeWidth="2.5" strokeLinejoin="round" />
  </Marked>
);

const SEEN: Record<DrawingName, () => ReactNode> = { computers: Computers, phone: Phone, unplugged: Unplugged, ready: Ready, central: Central };

/** The same things straight from the front, in layers, as the folder of Library and the pictures of the cards. */
export function Front({ of }: { of: DrawingName }) {
  const Seen = SEEN[of];
  return <Seen />;
}
