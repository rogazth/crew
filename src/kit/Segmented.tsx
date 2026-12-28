import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Icon, type IconName } from "./Icon";

/** One of a few, in words. The chosen one is raised, and slides to the next. With icons, only they are left where there is little room (`@container`). */
export function Segmented<T extends string>({
  label,
  options,
  value,
  disabled = false,
  onChange,
}: {
  label: string;
  options: readonly { id: T; label: string; icon?: IconName }[];
  /** Null: none of them. */
  value: T | null;
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  const at = options.findIndex((option) => option.id === value);
  const width = `calc((100% - 4px) / ${options.length})`;
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      disabled={disabled}
      onValueChange={(next) => onChange(next as T)}
      style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}
      className="relative grid flex-none rounded-[10px] bg-box p-0.5 data-disabled:opacity-45"
    >
      <i aria-hidden hidden={at < 0} style={{ width, transform: `translateX(${at * 100}%)` }} className="absolute inset-y-0.5 left-0.5 rounded-r2 bg-card shadow-lift transition-transform duration-220 ease-out" />
      {options.map((option) => (
        <Radio.Root
          key={option.id}
          value={option.id}
          data-tip={option.icon && option.label}
          className="relative flex h-7 items-center justify-center gap-1.5 rounded-r2 px-[11px] text-label font-medium text-t2 outline-none not-data-disabled:hover:text-t1 focus-visible:shadow-[var(--focusring)] data-checked:text-t1"
        >
          {option.icon && <Icon name={option.icon} size={15} />}
          <span className={option.icon ? "@max-[480px]:sr-only" : ""}>{option.label}</span>
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
