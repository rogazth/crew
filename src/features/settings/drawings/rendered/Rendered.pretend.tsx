import type { DrawingName } from "../Drawing";
import laptop from "./laptop.webp";
import { useMade } from "./looks.pretend";
import phone from "./phone.webp";
import plug from "./plug.webp";
import server from "./server.webp";
import { Soft } from "./Soft.pretend";
import "./rendered.css";

/** Each thing's picture, a square, and the corners of what it stands on, in hundredths of it. */
const THINGS = {
  laptop: { src: laptop, foot: "16.8,69.9 42.3,89.6 85.7,64.7 59.5,46.9" },
  server: { src: server, foot: "25.7,72.1 50.6,89.6 74.1,74.4 49.2,56.9" },
  plug: { src: plug, foot: "18,61 35.4,73 61.5,57.4 44,45.5" },
  // Its foot is never seen.
  phone: { src: phone, foot: null },
};
type Put = { thing: keyof typeof THINGS; at: readonly [number, number]; size: number };

/** What each drawing has, from back to front, each as large as the thing of the other way. */
const PUT: Record<DrawingName, readonly Put[]> = {
  computers: [
    { thing: "server", at: [93, -8], size: 152 },
    { thing: "laptop", at: [4, 10], size: 166 },
  ],
  phone: [{ thing: "phone", at: [40, -17], size: 240 }],
  unplugged: [{ thing: "plug", at: [3, -35], size: 230 }],
  ready: [{ thing: "laptop", at: [23, -15], size: 190 }],
  central: [{ thing: "laptop", at: [23, -15], size: 190 }],
};

const Things = ({ of }: { of: DrawingName }) =>
  PUT[of].map(({ thing, at: [left, top], size }) => {
    const { src, foot } = THINGS[thing];
    return (
      <span key={thing} className="rendered" style={{ left, top, width: size, height: size }}>
        {foot && (
          <svg viewBox="0 0 100 100">
            <polygon points={foot} />
          </svg>
        )}
        <img src={src} alt="" draggable={false} />
      </span>
    );
  });

/** A drawing in the way that is chosen, when it isn't the isometric one. */
export function Rendered({ of }: { of: DrawingName }) {
  const soft = useMade((state) => state.made === "soft");
  return soft ? <Soft of={of} /> : <Things of={of} />;
}
