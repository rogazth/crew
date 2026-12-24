import { Menu as Base } from "@base-ui/react/menu";
import { type CSSProperties, type ReactElement, type ReactNode, useEffect, useRef } from "react";
import { type Icon, icons } from "./icons";

/** The menu of the shell over Base UI's, which brings focus, keyboard, typeahead and the safe triangle of the submenus. */

const ICON = { size: 15, stroke: 1.5 };

interface MenuProps {
  trigger: ReactElement;
  children: ReactNode;
  header?: ReactNode;
  width?: number;
  side?: "top" | "bottom";
  align?: "start" | "end";
}

export function Menu({ trigger, children, header, width = 240, side = "bottom", align = "start" }: MenuProps) {
  return (
    <Base.Root modal={false}>
      <Base.Trigger render={trigger} />
      <Base.Portal>
        <Base.Positioner side={side} align={align} sideOffset={6} collisionPadding={8} className="menu-positioner">
          <Base.Popup className="menu" style={{ width }}>
            {header}
            <List focusFirst>{children}</List>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

/** The items, with one highlight that glides from one to the next instead of each lighting up. */
function List({ children, focusFirst = false }: { children: ReactNode; focusFirst?: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const element = list.current;
    const light = glow.current;
    if (!element || !light) return;
    const move = () => {
      const item = element.querySelector<HTMLElement>("[data-highlighted], [data-popup-open]");
      light.toggleAttribute("data-on", item !== null);
      if (!item) return;
      light.style.setProperty("--y", `${item.offsetTop}px`);
      light.style.setProperty("--h", `${item.offsetHeight}px`);
    };
    const observer = new MutationObserver(move);
    observer.observe(element, { subtree: true, attributeFilter: ["data-highlighted", "data-popup-open"] });
    move();
    return () => observer.disconnect();
  }, []);

  // Base UI only does this when the menu opens from the keyboard.
  useEffect(() => {
    if (!focusFirst) return;
    const frame = requestAnimationFrame(() => list.current?.querySelector<HTMLElement>("[role^=menuitem]")?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [focusFirst]);

  return (
    <div ref={list} className="menu-list" role="presentation">
      <span ref={glow} className="menu-glow" aria-hidden style={{ "--y": "0px", "--h": "32px" } as CSSProperties} />
      {children}
    </div>
  );
}

interface ItemProps {
  icon: Icon;
  label: string;
  onSelect?: () => void;
}

export function MenuItem({ icon: Glyph, label, onSelect }: ItemProps) {
  return (
    <Base.Item className="menu-item" onClick={onSelect}>
      <span className="menu-icon">
        <Glyph {...ICON} />
      </span>
      <span className="menu-label">{label}</span>
    </Base.Item>
  );
}

export function MenuSeparator() {
  return <Base.Separator className="menu-separator" />;
}

interface SubmenuProps {
  icon: Icon;
  label: string;
  children: ReactNode;
}

export function Submenu({ icon: Glyph, label, children }: SubmenuProps) {
  return (
    <Base.SubmenuRoot>
      <Base.SubmenuTrigger className="menu-item" openOnHover delay={80}>
        <span className="menu-icon">
          <Glyph {...ICON} />
        </span>
        <span className="menu-label">{label}</span>
        <span className="menu-more">
          <icons.chevronRight size={14} stroke={1.8} />
        </span>
      </Base.SubmenuTrigger>
      <Base.Portal>
        <Base.Positioner side="right" align="start" sideOffset={8} alignOffset={-4} collisionPadding={8} className="menu-positioner">
          <Base.Popup className="menu submenu">
            <List>{children}</List>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.SubmenuRoot>
  );
}

interface ChoicesProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; description?: string; icon?: ReactNode }[];
}

/** One of several. The menu closes on choosing. */
export function MenuChoices<T extends string>({ value, onChange, options }: ChoicesProps<T>) {
  return (
    <Base.RadioGroup value={value} onValueChange={(next: T) => onChange(next)}>
      {options.map((option) => (
        <Base.RadioItem key={option.value} value={option.value} className="menu-item" closeOnClick>
          {option.icon && <span className="menu-icon">{option.icon}</span>}
          <span className="menu-label">
            {option.label}
            {option.description && <small>{option.description}</small>}
          </span>
          <span className="menu-check">
            <Base.RadioItemIndicator render={<span />}>
              <icons.check size={14} stroke={1.9} />
            </Base.RadioItemIndicator>
          </span>
        </Base.RadioItem>
      ))}
    </Base.RadioGroup>
  );
}

export const menuIcon = (Glyph: Icon) => <Glyph {...ICON} />;
