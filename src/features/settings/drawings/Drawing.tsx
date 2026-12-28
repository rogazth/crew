import central from "./central.webp";
import computers from "./computers.webp";
import phone from "./phone.webp";
import ready from "./ready.webp";
import unplugged from "./unplugged.webp";
import "./drawing.css";

const DRAWN = { computers, phone, unplugged, ready, central };
export type DrawingName = keyof typeof DRAWN;

/** What a moment of Devices is about, as a thing one could hold. The phone goes on below its place, for a banner to cut it. */
export const Drawing = ({ of }: { of: DrawingName }) => (
  <span aria-hidden className="drawing">
    <img src={DRAWN[of]} alt="" draggable={false} width={236} height={224} className="pointer-events-none absolute top-0 left-0 max-w-none" />
  </span>
);
