import { Icon, type IconName } from "./Icon";

type StartsProps = { label: string; disabled?: boolean; lines: readonly { name: string; title?: string; icon?: IconName; go: () => void }[] };

/** Ways to begin, for something that is empty still: each is pressed, and changed after. */
export function Starts({ label, disabled = false, lines }: StartsProps) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {lines.map(({ name, title, icon, go }) => (
        <button
          key={name}
          type="button"
          title={title}
          disabled={disabled}
          onClick={go}
          className={`flex h-8 max-w-full items-center gap-[7px] rounded-full bg-card pr-3.5 text-t2 shadow-lift transition-colors duration-120 enabled:hover:bg-[color-mix(in_srgb,var(--card),var(--t1)_4%)] enabled:hover:text-t1 disabled:opacity-45 ${icon ? "pl-2.5" : "pl-3.5"}`}
        >
          {icon && <Icon name={icon} size={14} className="text-t3" />}
          <span className="truncate">{name}</span>
        </button>
      ))}
    </div>
  );
}
