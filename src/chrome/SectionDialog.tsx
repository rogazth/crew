// The settings of a thing with several sections, in a dialog over the window: its face and name head a sidebar of
// its sections (`head`, where they are edited too, so they show once and on every section), the one picked fills the page beside it, and `footer` stays at the page's foot. It moves in and out as
// the bot's does (useSettingsDialog) and holds the focus the same way (useModal); the workspace dialog is its use.
import { Tabs } from "@base-ui/react/tabs";
import { XIcon, type LucideIcon as Icon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { IconButton, SURFACE, Tooltip } from "./kit";
import { useModal } from "../hooks/useModal";

export type DialogSection<K extends string> = {
  key: K;
  label: string;
  icon: Icon;
  /** What in it needs a look, said by a dot beside its label and its tooltip. */
  alert?: string | undefined;
};

/** Why it was asked to go: Escape, its ×, or a press outside it. */
export type LeaveReason = "escape" | "close" | "outside";

export function SectionDialog<K extends string>({
  label,
  head,
  sections,
  section,
  onSection,
  title,
  subtitle,
  leaving,
  backdropRef,
  panelRef: panel,
  onLeave,
  footer,
  children,
}: {
  label: string;
  /** What tops the sidebar: its face and name. */
  head: ReactNode;
  sections: DialogSection<K>[];
  section: K;
  onSection: (section: K) => void;
  /** The page's heading, and the line under it. */
  title: string;
  subtitle?: ReactNode;
  leaving: boolean;
  backdropRef: RefObject<HTMLDivElement | null>;
  panelRef: RefObject<HTMLDivElement | null>;
  onLeave: (reason: LeaveReason) => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  useModal(panel);
  // A control gone with what it did (a row's ×, an Undo) leaves the focus on the page without a blur to say so, and an
  // Escape there would reach nothing: this one is the dialog's.
  const leave = useRef(onLeave);
  useLayoutEffect(() => {
    leave.current = onLeave;
  });
  useEffect(() => {
    const lost = (event: globalThis.KeyboardEvent) => {
      const el = panel.current;
      if (event.key !== "Escape" || event.defaultPrevented || !el || el.inert) return;
      if (document.activeElement !== null && document.activeElement !== document.body) return;
      event.preventDefault();
      leave.current("escape");
    };
    window.addEventListener("keydown", lost);
    return () => window.removeEventListener("keydown", lost);
  }, [panel]);
  return createPortal(
    <div role="presentation" className={`fixed inset-0 z-50 ${leaving ? "pointer-events-none" : ""}`} onMouseDown={() => onLeave("outside")}>
      <div ref={backdropRef} className="absolute inset-0 bg-(--backdrop)" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        inert={leaving}
        // Its top runs under the tab bar's window drag, which would take the clicks meant for it.
        data-tauri-drag-region="false"
        onMouseDown={(event) => event.stopPropagation()}
        // A field let go of by a key (Escape or Enter in a Kept), or a control that went with what it did, leaves the
        // focus nowhere, where Escape no longer reaches here: the panel takes it back.
        onBlur={(event) => {
          if (event.relatedTarget) return;
          const el = event.currentTarget;
          requestAnimationFrame(() => {
            if (el.isConnected && !el.inert && (document.activeElement === null || document.activeElement === document.body)) el.focus({ preventScroll: true });
          });
        }}
        onKeyDown={(event) => {
          // A menu opened from here is portaled out but its keys bubble through React: its Escape is its own.
          if (event.key !== "Escape" || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
          event.stopPropagation();
          onLeave("escape");
        }}
        className={`absolute top-1/2 left-1/2 h-[600px] max-h-[86vh] w-[820px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 overflow-hidden outline-none ${SURFACE}`}
      >
        <Tabs.Root
          orientation="vertical"
          value={section}
          onValueChange={(next) => onSection(next as K)}
          className="grid size-full grid-cols-[minmax(0,200px)_minmax(0,1fr)] max-[560px]:grid-cols-[minmax(0,1fr)] max-[560px]:grid-rows-[auto_minmax(0,1fr)]"
        >
          <nav aria-label="Sections" className="flex min-h-0 flex-col gap-3 bg-chrome p-2 max-[560px]:pb-1">
            <div className="min-w-0 px-1.5 pt-2.5 pb-1">{head}</div>
            <Tabs.List className="flex flex-col gap-0.5 max-[560px]:flex-row">
              {sections.map(({ key, label: text, icon: Glyph, alert }) => (
                <Tabs.Tab
                  key={key}
                  value={key}
                  data-section={key}
                  className="flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-text-muted outline-none transition-colors hover:bg-hover hover:text-text focus-visible:ring-2 focus-visible:ring-focus/50 data-active:bg-hover data-active:text-text"
                >
                  <Glyph className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{text}</span>
                  {alert && (
                    <Tooltip content={alert} side="right" render={<span className="-m-1 flex shrink-0 p-1" />}>
                      <span className="block size-1.5 rounded-full bg-danger" />
                      <span className="sr-only">{alert}</span>
                    </Tooltip>
                  )}
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </nav>
          <div className="relative flex min-h-0 min-w-0 flex-col">
            <Tabs.Panel key={section} value={section} className="min-h-0 flex-1 overflow-y-auto px-9 pt-8 pb-8 outline-none">
              <header className="pr-8 pb-5">
                <h2 className="text-[20px] leading-7 font-semibold tracking-[-0.015em]">{title}</h2>
                {subtitle && <p className="mt-1 text-[13px] leading-[18px] text-text-muted">{subtitle}</p>}
              </header>
              {children}
            </Tabs.Panel>
            {/* No rule over it: what scrolls fades into it. */}
            {footer && (
              <div className="relative flex min-h-[60px] shrink-0 items-center justify-end gap-2 px-9 pt-1 pb-5 before:pointer-events-none before:absolute before:inset-x-0 before:-top-8 before:h-8 before:bg-gradient-to-t before:from-surface before:to-transparent">
                {footer}
              </div>
            )}
            <IconButton icon={XIcon} label="Close" className="crew-float-ground absolute top-2.5 right-2.5 z-10 size-9" onClick={() => onLeave("close")} />
          </div>
        </Tabs.Root>
      </div>
    </div>,
    document.body,
  );
}
