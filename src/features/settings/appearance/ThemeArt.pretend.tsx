import { useId, type ReactNode } from "react";
import type { ColorMode } from "../../../lib/colorMode";

/** The sun, the moon, and both: drawn as the places are (assets/things). */
export function ThemeArt({ mode, size }: { mode: ColorMode; size: number }) {
  const id = useId();
  const tint = (part: string) => `url(#${id}${part})`;
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden className="block flex-none overflow-visible">
      <defs>
        <Tint id={`${id}rays`} from="#ffc04d" to="#ee8a1d" />
        <Tint id={`${id}sun`} from="#ffe48a" to="#fbbb36" />
        <Tint id={`${id}under`} from="#6a5be4" to="#4d3fc4" />
        <Tint id={`${id}moon`} from="#b8b0ff" to="#8d82f6" />
      </defs>
      {mode === "light" && <Sun rays={tint("rays")} face={tint("sun")} />}
      {mode === "dark" && <Moon under={tint("under")} face={tint("moon")} />}
      {mode === "system" && (
        <>
          <g transform="translate(-1.5 -1.5) scale(.76)">
            <Sun rays={tint("rays")} face={tint("sun")} />
          </g>
          <g transform="translate(12.5 12.5) scale(.68)">
            <Moon under={tint("under")} face={tint("moon")} />
          </g>
        </>
      )}
    </svg>
  );
}

const Tint = ({ id, from, to }: { id: string; from: string; to: string }): ReactNode => (
  <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
    <stop stopColor={from} />
    <stop offset="1" stopColor={to} />
  </linearGradient>
);

/** Eight thick rays, behind the disc. */
const Sun = ({ rays, face }: { rays: string; face: string }) => (
  <>
    <g fill={rays}>
      {[0, 45, 90, 135].map((turn) => (
        <rect key={turn} x="15" y="1" width="6" height="34" rx="3" transform={`rotate(${turn} 18 18)`} />
      ))}
    </g>
    <circle cx="18" cy="18" r="10.5" fill={face} />
    <path d="M8.6 15.4a9.8 9.8 0 0 1 18.8 0" fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth=".9" />
  </>
);

const CRESCENT = "M15.6 2.9C16.9 2.5 17.9 3.9 17.2 5.1A12 12 0 0 0 30.9 22.2C32.2 21.8 33.4 23 32.9 24.3A15.7 15.7 0 1 1 15.6 2.9z";
const Moon = ({ under, face }: { under: string; face: string }) => (
  <>
    <path d={CRESCENT} fill={under} transform="translate(0 2.2)" />
    <path d={CRESCENT} fill={face} />
    <path d="M2.9 17A15 15 0 0 1 14.6 3.7" fill="none" stroke="#fff" strokeOpacity=".6" strokeWidth=".9" />
    <circle cx="11" cy="20" r="2.2" fill="#fff" fillOpacity=".5" />
    <circle cx="17.6" cy="27" r="1.6" fill="#fff" fillOpacity=".5" />
  </>
);
