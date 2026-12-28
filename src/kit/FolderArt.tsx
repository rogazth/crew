import { useId } from "react";

/** A folder, in its colour and with its depth. In a `group/art` that is hovered, or that is `open`, it opens a little. */
export function FolderArt({ size, open = false }: { /** How wide it is. */ size: number; open?: boolean }) {
  const id = useId();
  const paper = open ? "-translate-y-1" : "group-hover/art:-translate-y-0.5 group-focus-visible/art:-translate-y-0.5 in-data-[drop=into]:-translate-y-1!";
  const front = open ? "scale-y-85" : "group-hover/art:scale-y-94 group-focus-visible/art:scale-y-94 in-data-[drop=into]:scale-y-85!";
  return (
    <svg width={size} height={(size * 40) / 48} viewBox="0 0 48 40" aria-hidden className="block flex-none overflow-visible">
      <defs>
        <linearGradient id={`${id}back`} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#2b8fee" />
          <stop offset="1" stopColor="#1a74cf" />
        </linearGradient>
        <linearGradient id={`${id}front`} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#7cc5ff" />
          <stop offset="1" stopColor="#48a5f8" />
        </linearGradient>
      </defs>
      <path d="M3 8.5A5.5 5.5 0 0 1 8.5 3h8.3c1.5 0 2.9.6 3.9 1.7l2.1 2.2c.7.7 1.6 1.1 2.6 1.1H39.5A5.5 5.5 0 0 1 45 13.5V30a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6Z" fill={`url(#${id}back)`} />
      <rect x="7.5" y="10.5" width="33" height="20" rx="2.5" fill="#fff" className={`transition-transform duration-200 ease-out ${paper}`} />
      <g style={{ transformOrigin: "24px 38px" }} className={`transition-transform duration-200 ease-out ${front}`}>
        <path d="M2 19.5A4.5 4.5 0 0 1 6.5 15h35a4.5 4.5 0 0 1 4.5 4.5V32a6 6 0 0 1-6 6H8a6 6 0 0 1-6-6Z" fill={`url(#${id}front)`} />
        <path d="M3 19.5A3.5 3.5 0 0 1 6.5 16h35a3.5 3.5 0 0 1 3.5 3.5" fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth=".9" />
      </g>
    </svg>
  );
}
