import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Icon, type IconName } from "./Icon";

type FiltersProps<T extends string> = {
  label: string;
  options: readonly { id: T; label: string; icon?: IconName }[];
  value: T;
  onChange: (value: T) => void;
};

/** What a page's things are narrowed to: a few words apart from one another, on as many lines as they take. The light under the chosen one slides to the next. */
export function Filters<T extends string>({ label, options, value, onChange }: FiltersProps<T>) {
  return (
    <RadioGroup aria-label={label} value={value} onValueChange={(next) => onChange(next as T)} className="relative flex min-w-0 flex-wrap gap-2">
      <i aria-hidden ref={follow} className="pointer-events-none absolute top-0 left-0 h-7 rounded-[6px] bg-on" />
      {options.map((option) => (
        <Radio.Root
          key={option.id}
          value={option.id}
          className="no-drag relative flex h-7 max-w-full flex-none items-center gap-1.5 rounded-[6px] px-2.5 text-t2 shadow-[inset_0_0_0_0.5px_var(--line)] transition-colors duration-120 outline-none hover:text-t1 focus-visible:shadow-[var(--focusring)] data-checked:text-t1"
        >
          {option.icon && <Icon name={option.icon} size={15} className="text-t3" />}
          <span className="truncate">{option.label}</span>
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}

const SLIDES = "transform 220ms var(--ease), width 220ms var(--ease)";

/** Their widths are their words': where the chosen one is, is only known once it is laid out. */
function follow(light: HTMLElement | null) {
  const list = light?.parentElement;
  if (!light || !list) return;
  let on: Element | null = null;
  const move = () => {
    const chosen = list.querySelector<HTMLElement>("[data-checked]");
    light.hidden = !chosen;
    if (!chosen) return void (on = null);
    // Only a choice slides. What moved because the page did is followed at once.
    light.style.transition = on && on !== chosen ? SLIDES : "none";
    on = chosen;
    light.style.transform = `translate(${chosen.offsetLeft}px, ${chosen.offsetTop}px)`;
    light.style.width = `${chosen.offsetWidth}px`;
  };
  const chose = new MutationObserver(move);
  chose.observe(list, { attributeFilter: ["data-checked"], childList: true, subtree: true });
  const sized = new ResizeObserver(move);
  sized.observe(list);
  move();
  return () => {
    chose.disconnect();
    sized.disconnect();
  };
}
