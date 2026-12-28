import { AppTile } from "../../../kit/AppRow";
import { Card } from "../../../kit/Card";
import { PickMark } from "../../../kit/Checkbox";
import { Field } from "../../../kit/Field";
import { FormField } from "../../../kit/Form";
import { Icon } from "../../../kit/Icon";
import { useAdding } from "../../../state/machineAdding";
import { Step } from "./Step";

/** Which one: by its address, or one of those that were found. */
export function ChooseStep({ onGo }: { onGo: () => void }) {
  const { typed, picked, found } = useAdding();
  return (
    <Step words="Which machine?" onGo={onGo}>
      <FormField name="Address">
        <Field data-first placeholder="Name or address, or user@address" value={typed} onChange={(event) => useAdding.setState({ typed: event.target.value, picked: null })} />
      </FormField>
      {found && found.length > 0 && (
        <section className="mt-5 flex flex-col gap-2 transition-opacity duration-150 ease-out starting:opacity-0">
          <h3 className="leading-5 font-medium text-t1">Found</h3>
          <Card role="radiogroup" aria-label="Found" data-fade className="max-h-54 overflow-y-auto [scrollbar-width:none]">
            {found.map(({ key, name, line, off }) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={picked === key}
                disabled={off !== null}
                onClick={() => useAdding.setState({ picked: key, typed: "" })}
                className="group/row flex h-13 w-full min-w-0 items-center gap-3 rounded-r2 px-2 text-left transition-colors duration-120 enabled:hover:bg-lit disabled:opacity-45"
              >
                <AppTile>
                  <Icon name="server" size={17} />
                </AppTile>
                <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch pr-1 shadow-[0_-1px_var(--line)] group-first/row:shadow-none group-hover/row:shadow-none [.group\/row:hover+.group\/row>&]:shadow-none">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium text-t1">{name}</span>
                    <span className="truncate text-label text-t3">{line}</span>
                  </span>
                  <PickMark only on={picked === key} />
                </span>
              </button>
            ))}
          </Card>
        </section>
      )}
    </Step>
  );
}
