// The menu of machines a workspace can go on: ticked on and off for one being made (NewWorkspace.tsx), or picked to add
// one in its settings (WorkspaceMachines.tsx). One that can't be chosen says why on its row, not only when pointed at.
import { Menu } from "@base-ui/react/menu";
import { CheckIcon } from "lucide-react";
import { useState, type ReactElement, type ReactNode } from "react";
import { EnvGlyph } from "./EnvBits";
import { PANEL, ROW } from "./kit";

export type MachineChoice = {
  key: string;
  name: string;
  local: boolean;
  /** Under its name: why it can't be chosen, or what choosing it means now. */
  note: string | null;
  disabled: boolean;
  /** Absent in a menu that only adds. */
  checked?: boolean;
};

export function MachineMenu({
  choices,
  onChoose,
  trigger,
  children,
  side = "bottom",
  align = "end",
}: {
  choices: MachineChoice[];
  onChoose: (key: string) => void;
  /** The button that opens it, and what it reads. */
  trigger: ReactElement;
  children: ReactNode;
  side?: "top" | "bottom";
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const face = (machine: MachineChoice) => (
    <>
      <EnvGlyph remote={!machine.local} className={`size-3.5 ${machine.disabled && !machine.checked ? "opacity-50" : ""}`} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate" title={machine.name}>
          {machine.name}
        </span>
        {machine.note && <span className="text-[11.5px] leading-4 whitespace-normal text-text-muted">{machine.note}</span>}
      </span>
    </>
  );
  const row = (machine: MachineChoice) => ({
    label: machine.name,
    disabled: machine.disabled,
    className: `${ROW} ${machine.note ? "h-auto! py-1.5" : ""} ${machine.disabled && !machine.checked ? "text-text-muted" : ""}`,
  });
  return (
    <Menu.Root open={open} onOpenChange={setOpen} modal={false}>
      <Menu.Trigger render={trigger}>{children}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side={side} align={align} sideOffset={4} className="z-50">
          <Menu.Popup
            aria-label="Machines"
            // It closes this, not the dialog it is in.
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
            }}
            className={`${PANEL} max-h-[min(300px,var(--available-height))]! w-72`}
          >
            {choices.map((machine) =>
              machine.checked === undefined ? (
                <Menu.Item key={machine.key} {...row(machine)} onClick={() => onChoose(machine.key)}>
                  {face(machine)}
                </Menu.Item>
              ) : (
                <Menu.CheckboxItem key={machine.key} {...row(machine)} checked={machine.checked} onCheckedChange={() => onChoose(machine.key)} closeOnClick={false}>
                  {face(machine)}
                  <CheckIcon className={`size-4 shrink-0 ${machine.checked ? "" : "invisible"}`} />
                </Menu.CheckboxItem>
              ),
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
