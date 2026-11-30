import { ArrowDownAZIcon, BanIcon, CircleCheckIcon, ArrowDownIcon, ArrowDownZAIcon, ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon, BellIcon, BetweenHorizontalEndIcon, BetweenHorizontalStartIcon, BetweenVerticalEndIcon, BetweenVerticalStartIcon, CodeIcon, CopyPlusIcon, DownloadIcon, TextAlignCenterIcon, TextAlignEndIcon, TextAlignStartIcon, BotIcon, BrushCleaningIcon, CheckCheckIcon, CheckIcon, ClipboardIcon, CopyIcon, ExternalLinkIcon, FoldHorizontalIcon, GitBranchIcon, PencilIcon, PinIcon, PlayIcon, PinOffIcon, RotateCcwIcon, UnfoldHorizontalIcon, SettingsIcon, SquareDashedMousePointerIcon, SquareIcon, SquareTerminalIcon, Trash2Icon, XIcon, type LucideIcon as Icon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { POPOVER } from "./kit";
import { COPY_PATH, SEPARATOR, type MenuAction, type MenuEntry, type MenuIcon, type MenuPoint } from "../lib/menu";

const ICONS: Record<MenuIcon, Icon> = {
  edit: PencilIcon,
  delete: Trash2Icon,
  copy: CopyIcon,
  paste: ClipboardIcon,
  clear: BrushCleaningIcon,
  "select-all": SquareDashedMousePointerIcon,
  close: XIcon,
  open: ExternalLinkIcon,
  bell: BellIcon,
  read: CheckCheckIcon,
  bot: BotIcon,
  terminal: SquareTerminalIcon,
  branch: GitBranchIcon,
  reopen: RotateCcwIcon,
  settings: SettingsIcon,
  pin: PinIcon,
  unpin: PinOffIcon,
  collapse: FoldHorizontalIcon,
  expand: UnfoldHorizontalIcon,
  play: PlayIcon,
  stop: SquareIcon,
  "row-above": BetweenHorizontalStartIcon,
  "row-below": BetweenHorizontalEndIcon,
  "column-left": BetweenVerticalStartIcon,
  "column-right": BetweenVerticalEndIcon,
  duplicate: CopyPlusIcon,
  "move-up": ArrowUpIcon,
  "move-down": ArrowDownIcon,
  "move-left": ArrowLeftIcon,
  "move-right": ArrowRightIcon,
  "sort-asc": ArrowDownAZIcon,
  "sort-desc": ArrowDownZAIcon,
  "align-left": TextAlignStartIcon,
  "align-center": TextAlignCenterIcon,
  "align-right": TextAlignEndIcon,
  code: CodeIcon,
  disable: BanIcon,
  enable: CircleCheckIcon,
  download: DownloadIcon,
};

type Props = {
  point: MenuPoint;
  actions: MenuEntry[];
  onPick: (id: string) => void;
  onClose: () => void;
  /** Said above the actions: whose menu this is, when a right-click leaves any doubt. */
  title?: string;
  /** A folder the menu is about: shown under the title, cut to its tail, and copied whole by a Copy Path action. */
  path?: string;
  /** When set, the name field sits at the top of the popover and focuses on open. */
  rename?: { initial: string; onCommit: (name: string) => void };
  /** As wide as its short labels, between a narrower floor and ceiling. */
  compact?: boolean;
  /** Where it mounts: inside a modal layer (the image viewer), so it sits over that and not under it. */
  container?: Element | null;
};

/** The end of a path, from a folder boundary: the part that tells one checkout from another. */
function pathTail(path: string, max = 30): string {
  const trimmed = path.replace(/\/+$/, "");
  if (trimmed.length <= max) return trimmed;
  const tail = trimmed.slice(-max);
  const cut = tail.indexOf("/");
  return `…${cut >= 0 ? tail.slice(cut) : tail}`;
}

/** Copy Path joins the first group of actions, unless the menu already has one. */
function withCopyPath(actions: MenuEntry[]): MenuEntry[] {
  if (actions.some((entry) => entry !== SEPARATOR && entry.id === COPY_PATH.id)) return actions;
  const at = actions.indexOf(SEPARATOR);
  return at < 0 ? [...actions, COPY_PATH] : [...actions.slice(0, at), COPY_PATH, ...actions.slice(at)];
}

/**
 * Right-click popover at the cursor, in the same frame as every other menu.
 * ↑↓ walk the actions and ↵ runs one.
 * Optional `rename` is an autofocused field in the popover, not a row replacement.
 */
export function ActionMenu({ point, actions: given, onPick: pick, onClose, title, path, rename, compact, container }: Props) {
  const actions = path ? withCopyPath(given) : given;
  const onPick = (id: string) => {
    if (path && id === COPY_PATH.id && !given.some((entry) => entry !== SEPARATOR && entry.id === id)) {
      void navigator.clipboard.writeText(path);
      onClose();
      return;
    }
    pick(id);
  };
  const surface = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const skipCommit = useRef(false);
  const [name, setName] = useState(rename?.initial ?? "");
  const runnable = actions.filter((entry): entry is MenuAction => entry !== SEPARATOR && !entry.disabled);
  const [cursor, setCursor] = useState(-1);
  // Opens like kit's popovers: the first frame holds the starting style, the next lets it scale in.
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  useLayoutEffect(() => {
    const el = surface.current;
    if (!el || !point) return;
    const { innerWidth, innerHeight } = window;
    // Its laid-out size, not its box on screen: the first frame is scaled down for the opening, and a menu measured
    // then would sit past the edge it is aligned to.
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    let left = point.align === "end" ? point.x - width : point.x;
    let top = point.y;
    if (left + width > innerWidth - 8) left = Math.max(8, innerWidth - width - 8);
    if (top + height > innerHeight - 8) top = Math.max(8, point.y - height);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    // It scales in from the corner at the cursor, wherever the menu had to flip.
    el.style.transformOrigin = `${left < point.x || point.align === "end" ? "right" : "left"} ${top < point.y ? "bottom" : "top"}`;
  }, [point]);

  useEffect(() => {
    if (rename) {
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    } else {
      surface.current?.focus();
    }
  }, [rename]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (surface.current?.contains(event.target as Node)) return;
      onClose();
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      skipCommit.current = true;
      onClose();
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  function commitRename() {
    const next = name.trim();
    if (rename && next && next !== rename.initial) rename.onCommit(next);
  }

  function onMenuKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target === input.current) {
      if (event.key === "Enter") {
        event.preventDefault();
        commitRename();
        onClose();
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setCursor(0);
        surface.current?.focus();
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setCursor((c) => (c + step + runnable.length) % runnable.length);
      return;
    }
    if (event.key === "Enter") {
      const hit = runnable[cursor];
      if (!hit) return;
      event.preventDefault();
      onPick(hit.id);
    }
  }

  function row(entry: MenuAction) {
    const Glyph = ICONS[entry.icon];
    const lit = runnable[cursor]?.id === entry.id;
    return (
      <button
        key={entry.id}
        type="button"
        role={entry.checked === undefined ? "menuitem" : "menuitemcheckbox"}
        aria-checked={entry.checked}
        disabled={entry.disabled}
        onMouseDown={(event) => event.preventDefault()}
        onMouseMove={() => setCursor(runnable.indexOf(entry))}
        onClick={() => onPick(entry.id)}
        className={`flex w-full cursor-default items-center gap-2 ${entry.hint ? "py-1.5" : "h-8"} rounded-lg px-2 text-left select-none ${
          entry.disabled
            ? "text-placeholder"
            : entry.danger
              ? `text-danger ${lit ? "bg-danger/10" : ""}`
              : lit
                ? "bg-hover"
                : ""
        }`}
      >
        <Glyph className={`size-4 shrink-0 ${entry.danger || entry.disabled ? "" : "text-icon"}`} />
        {entry.hint ? (
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{entry.label}</span>
            <span className="text-[11px] leading-snug text-text-muted">{entry.hint}</span>
          </span>
        ) : (
          <span className="min-w-0 flex-1 truncate">{entry.label}</span>
        )}
        {entry.checked && <CheckIcon className="size-3.5 shrink-0" />}
      </button>
    );
  }

  return createPortal(
    <div
      ref={surface}
      role="menu"
      tabIndex={-1}
      aria-label={title ?? "Actions"}
      onKeyDown={onMenuKey}
      onContextMenu={(event) => event.preventDefault()}
      {...(!entered && { "data-starting-style": "" })}
      className={`fixed z-50 ${compact ? "min-w-28 max-w-60" : "min-w-40 max-w-80"} p-1 ${POPOVER} ${rename || path ? "w-60" : "w-max"}`}
      style={{ left: point.x, top: point.y }}
    >
        {/* Zero intrinsic width: a long title or path is cut to the menu, it never makes the menu wider. */}
        {title && (
          <div className={`w-0 min-w-full truncate px-2 pt-1.5 ${path ? "text-[12px] font-medium text-text" : "pb-1 text-[11px] text-text-muted"}`}>
            {title}
          </div>
        )}
        {path && (
          <div title={path} className={`w-0 min-w-full truncate px-2 pb-1.5 text-[11px] text-text-muted ${title ? "" : "pt-1.5"}`}>
            {pathTail(path)}
          </div>
        )}
        {rename && (
          <input
            ref={input}
            autoFocus
            value={name}
            aria-label="Rename"
            spellCheck={false}
            onChange={(event) => setName(event.target.value)}
            onBlur={() => {
              if (!skipCommit.current) commitRename();
            }}
            className="mb-1 h-8 w-full rounded-md bg-canvas px-2.5 font-medium text-text ring ring-border outline-none focus:ring-[1.5px] focus:ring-focus/50"
          />
        )}
        {actions.map((entry, index) =>
          entry === SEPARATOR ? <div key={`separator-${index}`} role="separator" className="mx-2 my-1 h-px bg-border" /> : row(entry),
        )}
    </div>,
    container ?? document.body,
  );
}
