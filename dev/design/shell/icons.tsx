import { ArrowLeftRight, ArrowUpRight, BookText, Check, CircleQuestionMark, Copy, FileText, Info, type LucideIcon, Monitor, Moon, Palette, Pencil, Pin, Plug, Search, Settings, Sun, Trash2, Upload } from "lucide-react";
import type { ReactElement, ReactNode } from "react";

export interface IconProps {
  size?: number;
  /** Width of the line on the 24 grid. */
  stroke?: number;
}
export type Icon = (props: IconProps) => ReactElement;

const STROKE = 1.9;

function fromLucide(Glyph: LucideIcon): Icon {
  return ({ size = 16, stroke = STROKE }) => <Glyph size={size} strokeWidth={stroke} aria-hidden />;
}

/** For the few glyphs lucide draws differently. Same grid, same rules: round caps, no fill. */
function drawn(shape: ReactNode): Icon {
  return ({ size = 16, stroke = STROKE }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {shape}
    </svg>
  );
}

const sheetOutline = <path d="M7.6 3.2h8.8c3.9 0 5.5 1.4 5.5 5.1v7.4c0 3.7-1.6 5.1-5.5 5.1H7.6c-3.9 0-5.5-1.4-5.5-5.1V8.3c0-3.7 1.6-5.1 5.5-5.1Z" />;

export const icons = {
  sidebar: drawn(<>{sheetOutline}<path d="M9.4 3.4v17.2M5.2 7h.7M5.2 10h.7" /></>),
  panel: drawn(<>{sheetOutline}<path d="M14.6 3.4v17.2M18.1 7h.7M18.1 10h.7" /></>),
  compose: drawn(<path d="M11.2 5H8.7C4.9 5 3.2 6.6 3.2 10.2v5.4c0 3.6 1.7 5.2 5.5 5.2h4.9c3.8 0 5.5-1.6 5.5-5.2V13M8.2 16l1.2-4.6 7.9-8.3a2.1 2.1 0 0 1 3 0 2.1 2.1 0 0 1 0 3l-8 8.2L8.2 16ZM16 4.8l2.9 2.9" />),
  folder: drawn(<path d="M8 7.2h9.4c3 0 4.5 1.4 4.5 4.3v4.9c0 3-1.5 4.6-4.9 4.6H7.1c-3.4 0-4.9-1.6-4.9-4.6V7.5C2.2 4.5 3.5 3 6.1 3h1.6c2.6 0 3.8 1.2 4.3 4" />),
  blocks: drawn(
    <>
      <rect x="2.9" y="2.9" width="7.5" height="9.4" rx="2.4" />
      <rect x="13.6" y="2.9" width="7.5" height="5.5" rx="2.2" />
      <rect x="2.9" y="15.6" width="7.5" height="5.5" rx="2.2" />
      <rect x="13.6" y="11.7" width="7.5" height="9.4" rx="2.4" />
    </>,
  ),
  project: drawn(
    <>
      <path d="M2.6 20.4V8.4c0-1.7.8-2.6 2.5-2.6h1.6c1.4 0 1.9.4 2.7 1.5l.9 1.2h6.5c1.5 0 2.1.7 2.1 2.1v1.1" />
      <path d="m2.6 20.4 2.1-6.9c.4-1.4 1.1-1.9 2.6-1.9h13.2c1.2 0 1.5.6 1.2 1.7l-1.7 5.9c-.4 1.2-1 1.7-2.3 1.7H3.3c-.7 0-.8-.1-.7-.5Z" />
      <path d="M11.1 5c.9-1.7 2.3-2.6 4.3-2.6 2.2 0 3.9 1.2 4.7 3.3M22 2.9l-1.7 3.1-2.5-1.2" />
    </>,
  ),
  document: drawn(<path d="M13 2.2H9.4C5.8 2.2 4 4 4 7.7v8.6c0 3.7 1.8 5.5 5.4 5.5h5.2c3.6 0 5.4-1.8 5.4-5.5V9.4L13 2.2Zm0 .2v3.4c0 2.4 1.2 3.6 3.6 3.6h3.2M8.3 13h3.4M8.3 17h7.4" />),
  globe: drawn(
    <>
      <circle cx="12" cy="12" r="10" />
      <ellipse cx="12" cy="12" rx="4.2" ry="10" />
      <path d="M2.6 9h18.8M2.6 15h18.8" />
    </>,
  ),
  terminal: drawn(<path d="M7.6 3.4h8.8c3.9 0 5.5 1.4 5.5 5.1v7c0 3.7-1.6 5.1-5.5 5.1H7.6c-3.9 0-5.5-1.4-5.5-5.1v-7c0-3.7 1.6-5.1 5.5-5.1ZM6.7 9l3 2.7-3 2.7M12 16h4.4" />),
  notes: drawn(<path d="M7.4 2v3.4M11.7 2v3.4M16 2v3.4M20 11V8.6c0-3-1.5-4.7-4.6-4.7H8.3c-3.1 0-4.7 1.7-4.7 4.7v8.7c0 3 1.6 4.6 4.7 4.6h4M7.5 11h7.7M7.5 15h4.3M14.6 21.8l.5-2.6 4.4-4.6a1.4 1.4 0 0 1 2 2l-4.4 4.6-2.5.6Z" />),
  share: drawn(
    <>
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="6.2" r="3" />
      <circle cx="18" cy="17.8" r="3" />
      <path d="m8.9 10.6 6.2-3M8.9 13.4l6.2 3" />
    </>,
  ),
  more: drawn(
    <g fill="currentColor" stroke="none">
      <circle cx="6" cy="12.4" r="1.9" />
      <circle cx="12" cy="12.4" r="1.9" />
      <circle cx="18" cy="12.4" r="1.9" />
    </g>,
  ),
  plus: drawn(<path d="M12 4.2v15.6M4.2 12h15.6" />),
  chart: drawn(<path d="M8.6 2.6h6.8c4 0 6 2 6 6v6.8c0 4-2 6-6 6H8.6c-4 0-6-2-6-6V8.6c0-4 2-6 6-6ZM7.2 13v4M12 6.8V17M16.8 10.6V17" />),
  usage: drawn(<path d="M8.6 2.6h6.8c4 0 6 2 6 6v6.8c0 4-2 6-6 6H8.6c-4 0-6-2-6-6V8.6c0-4 2-6 6-6ZM6.6 14l3-3.2c.4-.4.8-.4 1.2 0l2.2 2.2c.4.4.8.4 1.2 0l3.2-3.6" />),
  clock: drawn(<><circle cx="12" cy="12" r="9.6" /><path d="M12 7.4V12l1.8 2.4" /></>),
  file: fromLucide(FileText),
  /** Smaller inside the same box, for the groups of the guide. */
  caretDown: drawn(<path d="m7 10.2 5 4.3 5-4.3" />),
  caretUp: drawn(<path d="m7 14 5-4.3 5 4.3" />),
  find: drawn(<path d="M10.8 3.7a7.1 7.1 0 1 1 0 14.2 7.1 7.1 0 0 1 0-14.2ZM16 16l4.6 4.6" />),
  arrowOut: fromLucide(ArrowUpRight),
  book: fromLucide(BookText),
  card: drawn(<path d="M7.4 4.3h9.2c3.6 0 5.2 1.3 5.2 4.7v6c0 3.4-1.6 4.7-5.2 4.7H7.4c-3.6 0-5.2-1.3-5.2-4.7V9c0-3.4 1.6-4.7 5.2-4.7ZM2.4 9.4h19.2M9.8 15.6h1.5M14.3 15.6h3.3" />),
  check: fromLucide(Check),
  chevronDown: drawn(<path d="m6 9.1 4.3 4.7c1 1.1 2.4 1.1 3.4 0L18 9.1" />),
  chevronRight: drawn(<path d="m9.1 6 4.7 4.3c1.1 1 1.1 2.4 0 3.4L9.1 18" />),
  close: drawn(<path d="m6 6 12 12M18 6 6 18" />),
  copy: fromLucide(Copy),
  download: drawn(<path d="M10 3.4h4v7.3h2.7c1 0 1.3.9.7 1.6l-4.2 4.6c-.7.7-1.7.7-2.4 0l-4.2-4.6c-.6-.7-.3-1.6.7-1.6H10V3.4ZM4.6 20.6h14.8" />),
  enter: drawn(<path d="M19 7.4v3.4c0 1.9-.8 2.7-2.7 2.7H5.2M8.3 10.3l-3.2 3.2 3.2 3.2" />),
  help: fromLucide(CircleQuestionMark),
  info: fromLucide(Info),
  invite: drawn(
    <>
      <circle cx="11" cy="6.8" r="4.2" />
      <path d="M2.6 21c.4-4.6 3.6-7.4 8.4-7.4 1.1 0 2.2.2 3.2.5M18 15.7v6.2M14.9 18.8h6.2" />
    </>,
  ),
  languages: drawn(<path d="M7.2 13.6H5.6c-2.3 0-3.4-1.1-3.4-3.4V5.6c0-2.3 1.1-3.4 3.4-3.4h4.6c2.3 0 3.4 1.1 3.4 3.4v1.6M13.8 10.4h4.6c2.3 0 3.4 1.1 3.4 3.4v4.6c0 2.3-1.1 3.4-3.4 3.4h-4.6c-2.3 0-3.4-1.1-3.4-3.4v-4.6c0-2.3 1.1-3.4 3.4-3.4ZM13.9 18.4l2.2-5 2.2 5M14.7 16.9h2.8M5 5.5h5.8M7.9 4.5v1M9.8 5.6c-.6 2.2-2 3.8-4.3 4.7M6.2 7.3c.6 1 1.5 1.9 2.7 2.5M17 2.4h1.2c2 0 3 1 3 3v1.2M2.4 17v1.2c0 2 1 3 3 3h1.2" />),
  logOut: drawn(<path d="M14.2 7.6c-.2-2.5-1.7-3.6-4.7-4.1C5 2.8 3.2 3.9 3.2 8v8c0 4.1 1.8 5.2 6.3 4.5 3-.5 4.5-1.6 4.7-4.1M9.6 12h12.2M18.6 8.8l3.2 3.2-3.2 3.2" />),
  members: drawn(
    <>
      <circle cx="14.3" cy="6.9" r="4.2" />
      <path d="M14.3 14.2c4.5 0 7.5 2 7.5 4.8 0 1.2-.6 2-2.1 2H8.9c-1.5 0-2.1-.8-2.1-2 0-2.8 3-4.8 7.5-4.8ZM6.9 10.6C5.3 9.9 4.3 8.6 4.3 6.9s1-3 2.6-3.7M4.7 14.6c-1.6.8-2.5 2.1-2.5 3.8 0 1 .4 1.7 1.3 2.1" />
    </>,
  ),
  monitor: fromLucide(Monitor),
  moon: fromLucide(Moon),
  palette: fromLucide(Palette),
  pencil: fromLucide(Pencil),
  pin: fromLucide(Pin),
  plug: fromLucide(Plug),
  search: fromLucide(Search),
  settings: fromLucide(Settings),
  sun: fromLucide(Sun),
  swap: fromLucide(ArrowLeftRight),
  trash: fromLucide(Trash2),
  upload: fromLucide(Upload),
} satisfies Record<string, Icon>;
