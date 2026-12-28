import { qrOf } from "../lib/qr";

/** The air it needs around, in squares of its own. */
const AIR = 3;

/** What a phone's camera opens. Dark on light in either theme: not every camera reads the other way. Nothing, for a text it has no room for. */
export function QrCode({ text, label, size }: { text: string; label: string; size: number }) {
  const code = qrOf(text);
  if (!code) return null;
  const side = code.length + AIR * 2;
  const path = code.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + AIR} ${y + AIR}h1v1h-1z` : ""))).join("");
  return (
    <svg role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${side} ${side}`} shapeRendering="crispEdges" className="block flex-none rounded-r2 bg-[#fff] shadow-lift">
      <path d={path} fill="#111" />
    </svg>
  );
}
