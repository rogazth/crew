import { Icon } from "../../../kit/Icon";
import { ITEM } from "../../../kit/popup";
import { useWorkspaces } from "../../../state/workspaces";

/** The workspaces something is for: every one, those to come too, or the ones that are picked. */
export function WorkspacePicks({ value, onChange }: { value: string[] | null; onChange: (value: string[] | null) => void }) {
  const list = useWorkspaces((state) => state.list);
  const flip = (id: string) => {
    if (value === null) return onChange([id]);
    onChange(value.includes(id) ? value.filter((other) => other !== id) : [...value, id]);
  };
  return (
    <div role="group" aria-label="Workspaces" className="flex min-h-0 flex-col">
      <Pick name="All workspaces" on={value === null} onPick={() => onChange(null)} />
      <span aria-hidden className="mx-2 my-1 h-px flex-none bg-line" />
      <div data-fade className="flex max-h-56 flex-col overflow-y-auto [scrollbar-width:none]">
        {list.map(({ id, name }) => (
          <Pick key={id} name={name} on={value?.includes(id) ?? false} onPick={() => flip(id)} />
        ))}
      </div>
    </div>
  );
}

export function Pick({ name, on, only = false, onPick }: { name: string; on: boolean; /** It is one of several, and never off by itself. */ only?: boolean; onPick: () => void }) {
  return (
    <button type="button" role={only ? "radio" : "checkbox"} aria-checked={on} className={`${ITEM} pl-2.5 text-left transition-colors duration-120 hover:bg-hover`} onClick={onPick}>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span className="w-4 flex-none">{on && <Icon name="check" size={15} />}</span>
    </button>
  );
}
