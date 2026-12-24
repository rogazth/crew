import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Slider as BaseSlider } from "@base-ui/react/slider";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import { Check as CheckIcon, ChevronDown, ChevronRight, Minus, Search, type LucideIcon } from "lucide-react";
import {
  createContext,
  isValidElement,
  useContext,
  useId,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type RefObject,
  type TextareaHTMLAttributes,
} from "react";
import type { Slots } from "../types";

/** The scoped window: where popups mount, so they keep the direction's variables, and what the direction draws itself. */
export const Scope = createContext<{ root: RefObject<HTMLDivElement | null>; slots: Slots }>({ root: { current: null }, slots: {} });
export const useScope = () => useContext(Scope);

export const cx = (...c: (string | false | undefined | null)[]) => c.filter(Boolean).join(" ");

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "primary" | "default" | "quiet" | "danger"; small?: boolean; icon?: LucideIcon };
export function Button({ kind = "default", small, icon: Icon, className, children, ...rest }: ButtonProps) {
  return (
    <button type="button" className={cx("k-btn", className)} data-kind={kind} data-small={small || undefined} {...rest}>
      {Icon && <Icon />}
      {children && <span>{children}</span>}
    </button>
  );
}

export function IconButton({ label, icon: Icon, tip = true, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: LucideIcon; tip?: boolean }) {
  const b = (
    <button type="button" className={cx("k-ibtn", className)} aria-label={label} {...rest}>
      <Icon />
    </button>
  );
  return tip ? <Tip text={label}>{b}</Tip> : b;
}

export function Tip({ text, children, side = "top", open }: { text: string; children: ReactElement<Record<string, unknown>>; side?: "top" | "bottom" | "left" | "right"; open?: boolean }) {
  const { root } = useScope();
  return (
    <BaseTooltip.Root {...(open !== undefined ? { open } : {})}>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal container={root}>
        <BaseTooltip.Positioner side={side} sideOffset={6} className="k-pos">
          <BaseTooltip.Popup className="k-tip">{text}</BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}

export function Field({ label, lead: Lead, trail, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label?: string; lead?: LucideIcon; trail?: ReactNode }) {
  const id = useId();
  return (
    <div className={cx("k-field", className)}>
      {label && <label htmlFor={id}>{label}</label>}
      <div className="k-input">
        {Lead && <Lead />}
        <input id={id} spellCheck={false} {...rest} />
        {trail}
      </div>
    </div>
  );
}

export function Area({ label, className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string }) {
  const id = useId();
  return (
    <div className={cx("k-field", className)}>
      {label && <label htmlFor={id}>{label}</label>}
      <div className="k-input" data-area>
        <textarea id={id} spellCheck={false} {...rest} />
      </div>
    </div>
  );
}

export const SearchField = (p: InputHTMLAttributes<HTMLInputElement>) => <Field lead={Search} {...p} />;

export function Switch({ label, defaultChecked, disabled }: { label: string; defaultChecked?: boolean; disabled?: boolean }) {
  return (
    <BaseSwitch.Root className="k-switch" aria-label={label} defaultChecked={defaultChecked ?? false} disabled={disabled ?? false}>
      <BaseSwitch.Thumb className="k-thumb" />
    </BaseSwitch.Root>
  );
}

export function Checkbox({ label, initial = false, mixed }: { label: string; initial?: boolean; mixed?: boolean }) {
  const [on, set] = useState(initial);
  return (
    <button type="button" role="checkbox" aria-checked={mixed ? "mixed" : on} className="k-check" onClick={() => set(!on)}>
      <i>{mixed ? <Minus /> : <CheckIcon />}</i>
      <span>{label}</span>
    </button>
  );
}

export function Radios({ label, options, initial = 0 }: { label: string; options: string[]; initial?: number }) {
  const [on, set] = useState(initial);
  return (
    <div role="radiogroup" aria-label={label} className="k-radios">
      {options.map((o, i) => (
        <button key={o} type="button" role="radio" aria-checked={i === on} className="k-radio" onClick={() => set(i)}>
          <i />
          <span>{o}</span>
        </button>
      ))}
    </div>
  );
}

/** Equal parts and one pill that slides: the eye follows what moved. */
export function Segmented({ label, options, initial = 0, onChange }: { label: string; options: string[]; initial?: number; onChange?: (i: number) => void }) {
  const [on, set] = useState(initial);
  return (
    <div role="radiogroup" aria-label={label} className="k-seg" style={{ "--n": options.length, "--i": on } as CSSProperties}>
      <i className="k-seg-pill" />
      {options.map((o, i) => (
        <button
          key={o}
          type="button"
          role="radio"
          aria-checked={i === on}
          onClick={() => {
            set(i);
            onChange?.(i);
          }}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

export function Slider({ label, initial = 60, step = 1, marks }: { label: string; initial?: number; step?: number; marks?: number }) {
  return (
    <BaseSlider.Root className="k-slider" defaultValue={initial} step={step} aria-label={label} style={{ "--marks": marks ?? 0 } as CSSProperties} data-marks={marks || undefined}>
      <BaseSlider.Control className="k-slider-control">
        <BaseSlider.Track className="k-slider-track">
          <BaseSlider.Indicator className="k-slider-fill" />
          <BaseSlider.Thumb className="k-slider-thumb" aria-label={label} />
        </BaseSlider.Track>
      </BaseSlider.Control>
    </BaseSlider.Root>
  );
}

export type MenuEntry = { label: string; icon?: LucideIcon | ReactElement; hint?: string; checked?: boolean; danger?: boolean; sub?: MenuEntry[]; onPick?: () => void } | "-" | { group: string };
const Glyph = ({ of }: { of?: LucideIcon | ReactElement | undefined }) => {
  if (!of) return null;
  if (isValidElement(of)) return of;
  const I = of as LucideIcon;
  return <I />;
};
function Entries({ items }: { items: MenuEntry[] }) {
  const { root } = useScope();
  return items.map((it, i) => {
    if (it === "-") return <BaseMenu.Separator key={i} className="k-sep" />;
    if ("group" in it) return <div key={i} className="k-group">{it.group}</div>;
    if (it.sub)
      return (
        <BaseMenu.SubmenuRoot key={it.label}>
          <BaseMenu.SubmenuTrigger className="k-item">
            <Glyph of={it.icon} />
            <span>{it.label}</span>
            <ChevronRight className="k-item-end" />
          </BaseMenu.SubmenuTrigger>
          <BaseMenu.Portal container={root}>
            <BaseMenu.Positioner className="k-pos" sideOffset={2} alignOffset={-5}>
              <BaseMenu.Popup className="k-menu">
                <Entries items={it.sub} />
              </BaseMenu.Popup>
            </BaseMenu.Positioner>
          </BaseMenu.Portal>
        </BaseMenu.SubmenuRoot>
      );
    return (
      <BaseMenu.Item key={it.label} className="k-item" data-danger={it.danger || undefined} data-on={it.checked || undefined} onClick={() => it.onPick?.()}>
        <Glyph of={it.icon} />
        <span>{it.label}</span>
        {it.hint && <small>{it.hint}</small>}
        {it.checked && <CheckIcon className="k-item-end" />}
      </BaseMenu.Item>
    );
  });
}

export function Menu({ trigger, items, side = "bottom", align = "start", defaultOpen, width }: { trigger: ReactElement<Record<string, unknown>>; items: MenuEntry[]; side?: "top" | "bottom" | "left" | "right"; align?: "start" | "center" | "end"; defaultOpen?: boolean; width?: number }) {
  const { root } = useScope();
  return (
    <BaseMenu.Root modal={false} defaultOpen={defaultOpen ?? false}>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal container={root}>
        <BaseMenu.Positioner className="k-pos" side={side} align={align} sideOffset={6} collisionPadding={8}>
          <BaseMenu.Popup className="k-menu" style={width ? { width } : undefined}>
            <Entries items={items} />
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

/** The same rows, open and in the page: to compare styles without opening anything. */
export function MenuStill({ items, active = -1, width }: { items: MenuEntry[]; active?: number; width?: number }) {
  return (
    <div className="k-menu" data-still style={width ? { width } : undefined}>
      {items.map((it, i) => {
        if (it === "-") return <div key={i} className="k-sep" />;
        if ("group" in it) return <div key={i} className="k-group">{it.group}</div>;
        return (
          <div key={it.label} className="k-item" data-highlighted={i === active ? "" : undefined} data-danger={it.danger || undefined} data-on={it.checked || undefined}>
            <Glyph of={it.icon} />
            <span>{it.label}</span>
            {it.hint && <small>{it.hint}</small>}
            {it.checked && <CheckIcon className="k-item-end" />}
            {it.sub && <ChevronRight className="k-item-end" />}
          </div>
        );
      })}
    </div>
  );
}

export function Select({ label, options, initial = 0, icons }: { label: string; options: string[]; initial?: number; icons?: ReactElement[] }) {
  const [on, set] = useState(initial);
  return (
    <Menu
      trigger={
        <button type="button" className="k-select" aria-label={label}>
          {icons?.[on]}
          <span>{options[on]}</span>
          <ChevronDown />
        </button>
      }
      items={options.map((o, i) => ({ label: o, checked: i === on, icon: icons?.[i], onPick: () => set(i) }))}
    />
  );
}

export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="k-kbd">{children}</kbd>;
export const Badge = ({ children, tone }: { children: ReactNode; tone?: "needs" | "fail" | "warn" | "ok" }) => <span className="k-badge" data-tone={tone}>{children}</span>;

export type Status = "idle" | "working" | "needs" | "unread" | "failed";
const SAYS: Record<Status, string> = { idle: "Idle", working: "Working", needs: "Needs you", unread: "Unread", failed: "Failed" };
/** One place says how a session is. Idle says nothing. */
export function State({ of }: { of: Status }) {
  if (of === "idle") return null;
  return (
    <span className="k-state" data-state={of} role="img" aria-label={SAYS[of]}>
      {of === "working" ? <Working /> : <i />}
    </span>
  );
}

export function Working({ size = 14 }: { size?: number }) {
  const { slots } = useScope();
  if (slots.Working) return <slots.Working size={size} />;
  return (
    <span className="k-working" style={{ "--s": `${size}px` } as CSSProperties}>
      <i />
      <i />
      <i />
    </span>
  );
}

export const BOTS: Record<string, { hue: number; shape: number }> = { Iris: { hue: 28, shape: 0 }, Otto: { hue: 212, shape: 1 }, Nora: { hue: 152, shape: 2 }, Milo: { hue: 330, shape: 3 } };
const SHAPES = ["50%", "34%", "50% 50% 38% 38%", "42% 58% 46% 54%"];
export function Face({ bot, size = 20, busy }: { bot: string; size?: number; busy?: boolean }) {
  const { slots } = useScope();
  if (slots.Face) return <slots.Face bot={bot} size={size} busy={busy ?? false} />;
  const b = BOTS[bot] ?? BOTS.Iris!;
  return (
    <span className="k-face" data-busy={busy || undefined} style={{ "--s": `${size}px`, "--hue": b.hue, borderRadius: SHAPES[b.shape] } as CSSProperties} role="img" aria-label={bot}>
      <i />
      <i />
    </span>
  );
}

export function Quota({ left, label }: { left: number; label: string }) {
  const { slots } = useScope();
  if (slots.Quota) return <slots.Quota left={left} label={label} />;
  const r = 7;
  const c = 2 * Math.PI * r;
  return (
    <svg className="k-quota" viewBox="0 0 18 18" role="img" aria-label={`${label}, ${Math.round(left * 100)}% left`} data-low={left < 0.15 || undefined}>
      <circle cx="9" cy="9" r={r} />
      <circle cx="9" cy="9" r={r} strokeDasharray={`${c * left} ${c}`} transform="rotate(-90 9 9)" />
    </svg>
  );
}

export const Progress = ({ value, label }: { value: number; label: string }) => (
  <div className="k-progress" role="progressbar" aria-label={label} aria-valuenow={value} style={{ "--v": `${value}%` } as CSSProperties}>
    <i />
  </div>
);

export function Toast({ title, action, bot }: { title: string; action?: string; bot?: string }) {
  return (
    <div className="k-toast">
      {bot && <Face bot={bot} size={22} />}
      <span>{title}</span>
      {action && <Button small kind="quiet">{action}</Button>}
    </div>
  );
}
