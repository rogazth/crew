import { Popover } from "@base-ui/react/popover";
import { Chip } from "../../../kit/Chip";
import { Icon } from "../../../kit/Icon";
import { PopCard } from "../../../kit/PopCard";
import { ITEM } from "../../../kit/popup";
import { WherePicker } from "../../../kit/WherePicker";
import { sharedList } from "../../../lib/client/registry";
import { isOnDisk } from "../../../lib/newWorkspace";
import { useMachineChoices } from "../../../state/machines";
import { machinesOf, pickMachine, useDraft } from "./draft";

const iconOf = (local: boolean) => (local ? "laptop" : "server");

/** The machine it will be on, or the machines where they share their workspaces. With only one there is nothing to say. */
export function MachinePicks({ disabled }: { disabled: boolean }) {
  const choices = useMachineChoices();
  const machines = useDraft((state) => state.machines);
  const drafts = useDraft((state) => state.drafts);
  const { several, list } = choices;
  if (list.length === 0) return sharedList() && <p className="mt-3 text-label text-t2">{sharedList()?.central?.name ?? "The machine"} keeps your workspaces, and it is off</p>;
  if (list.length === 1) return null;

  const on = machinesOf({ machines, drafts }, choices);
  if (!several)
    return (
      <div className="mt-3 -ml-2 flex">
        <WherePicker label="Machine" now={on[0]!} all={list.map(({ id, local, name, blocked }) => ({ id, icon: iconOf(local), name, off: blocked }))} onPick={pickMachine} />
      </div>
    );

  const folders = drafts.some(isOnDisk);
  const names = list.filter(({ id }) => on.includes(id)).map(({ name }) => name);
  return (
    <div className="mt-3 -ml-2 flex">
      <Popover.Root>
        <Popover.Trigger disabled={disabled} render={<Chip aria-label={`Machines: ${names.join(", ")}`} picture={<Icon name={iconOf(list.some(({ id, local }) => local && on.includes(id)))} size={14} />} />}>
          <span className="truncate">{new Intl.ListFormat("en").format(names)}</span>
        </Popover.Trigger>
        <PopCard label="Machines" className="min-w-56">
          {list.map(({ id, local, name, blocked, fact }) => {
            const picked = on.includes(id);
            const why = blocked ?? (picked ? (on.length === 1 ? "Only one" : local && folders ? "Has the folders" : null) : null);
            return (
              <button
                key={id}
                type="button"
                role="checkbox"
                aria-checked={picked}
                disabled={why !== null}
                className={`${ITEM} transition-colors duration-120 enabled:hover:bg-hover`}
                onClick={() => pickMachine(id)}
              >
                <span className="grid w-5 flex-none place-items-center text-t3">
                  <Icon name={iconOf(local)} size={15} />
                </span>
                <span className={`min-w-0 flex-1 truncate text-left ${blocked ? "text-t3" : ""}`}>{name}</span>
                {(why ?? fact) && <span className="flex-none pl-3 text-label text-t3">{why ?? fact}</span>}
                <span className="w-4 flex-none">{picked && <Icon name="check" size={15} />}</span>
              </button>
            );
          })}
        </PopCard>
      </Popover.Root>
    </div>
  );
}
