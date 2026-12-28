import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Icon } from "./Icon";
import type { FileView } from "./FileTile";

const VIEWS = [
  { id: "grid", name: "Grid" },
  { id: "list", name: "List" },
] as const;

/** Whether things are laid out in a grid or as a list. */
export function ViewSwitch({ value, onChange }: { value: FileView; onChange: (value: FileView) => void }) {
  return (
    <RadioGroup aria-label="View" value={value} onValueChange={(next) => onChange(next as FileView)} className="relative flex h-7 flex-none gap-0.5 rounded-[6px] bg-box p-0.5">
      <i aria-hidden className={`absolute top-0.5 left-0.5 h-6 w-7 rounded-[4px] bg-card shadow-lift in-data-phone:w-11 transition-transform duration-220 ease-out dark:bg-(--raised) ${value === "list" ? "translate-x-[30px] in-data-phone:translate-x-[46px]" : ""}`} />
      {VIEWS.map(({ id, name }) => (
        <Radio.Root key={id} value={id} aria-label={name} data-tip={name} className="no-drag relative grid h-6 w-7 place-items-center in-data-phone:w-11 in-data-phone:after:absolute in-data-phone:after:inset-x-0 in-data-phone:after:-inset-y-1 rounded-[4px] text-quiet transition-colors duration-120 outline-none hover:text-t1 focus-visible:shadow-[var(--focusring)] data-checked:text-t1">
          <Icon name={id} size={15} />
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
