import { Popover } from "@base-ui/react/popover";
import { PickMark } from "../../../kit/Checkbox";
import { FormButtons } from "../../../kit/Form";
import { Icon } from "../../../kit/Icon";
import { Lead } from "../../../kit/Menu";
import { PopCard } from "../../../kit/PopCard";
import { FIELD, FIELD_MORE, ITEM } from "../../../kit/popup";
import { Select } from "../../../kit/Select";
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
  if (list.length === 0) return sharedList() && <p className="mb-4 text-label text-t2">{sharedList()?.central?.name ?? "The machine"} keeps your workspaces, and it is off</p>;
  if (list.length === 1) return null;

  const on = machinesOf({ machines, drafts }, choices);
  if (!several)
    return (
      <div className="mb-4">
        <FormButtons name="Machine">
          <Select
            label="Machine"
            className="flex-1"
            options={list.map(({ id, local, name, blocked }) => ({ value: id, label: name, picture: <Icon name={iconOf(local)} size={15} />, off: blocked }))}
            value={on[0]!}
            disabled={disabled}
            onChange={pickMachine}
          />
        </FormButtons>
      </div>
    );

  const folders = drafts.some(isOnDisk);
  const names = list.filter(({ id }) => on.includes(id)).map(({ name }) => name);
  return (
    <div className="mb-4">
      <FormButtons name="Machines">
        <Popover.Root>
          <Popover.Trigger disabled={disabled} aria-label={`Machines: ${names.join(", ")}`} className={`${FIELD} flex-1`}>
            <Icon name={iconOf(list.some(({ id, local }) => local && on.includes(id)))} size={15} className="flex-none text-quiet" />
            <span className="min-w-0 flex-1 truncate">{new Intl.ListFormat("en").format(names)}</span>
            <Icon name="chevron-down" size={14} className={FIELD_MORE} />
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
                  <PickMark on={picked} />
                  <Lead>
                    <Icon name={iconOf(local)} size={15} />
                  </Lead>
                  <span className={`min-w-0 flex-1 truncate text-left ${blocked ? "text-t3" : ""}`}>{name}</span>
                  {(why ?? fact) && <span className="flex-none pl-3 text-label text-t3">{why ?? fact}</span>}
                </button>
              );
            })}
          </PopCard>
        </Popover.Root>
      </FormButtons>
    </div>
  );
}
