// Which machine is Central, picked from the others in Settings › Machines. Change stays
// off until another is picked, and asks first. The accounts move along; those of a
// machine that is off are on hold until it is back.
import { Select as BaseSelect } from "@base-ui/react/select";
import { CheckIcon, ChevronDownIcon, LaptopIcon, LockIcon, ServerIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { ConfirmDialog, type Confirm } from "../../../chrome/ConfirmDialog";
import { DialogFooter, DialogHeader } from "../../../chrome/DialogParts";
import { Button, Overlay, PANEL, ROW } from "../../../chrome/kit";
import { LOCAL } from "../../../lib/client/route";
import { linkLine } from "../../../lib/vaultLink";
import { plural } from "./lib";
import { changeVault, needsTailscale, refreshVault, useVault, type Machine } from "./vault";

/** One line on where a machine stands with the vault. */
function standing(machine: Machine, vaultEnv: string): string {
  if (!machine.online) return "Off";
  const status = machine.status;
  if (machine.envId === vaultEnv) {
    const using = status?.machines.length ?? 0;
    return using > 0 ? `Your Central, ${plural(using, "machine")} connected` : "Your Central";
  }
  if (!status) return "Can’t be reached";
  if (status.holds) return "Not connected";
  return linkLine(status);
}

/** The confirmation's one line: what changing the vault to `to` does to the accounts. */
function costOf(to: Machine, from: Machine | undefined): string {
  const own = to.status?.holds && to.status.grants > 0 ? ` Accounts already on ${to.name} will be removed.` : "";
  if (!from) return `You’ll need to sign in to all accounts again.${own}`;
  if (!from.online) return `${from.name} is off, so your accounts will be on hold until it’s back on.${own}`;
  return `Your accounts move there and stay signed in.${own}`;
}

/** A machine as the box and its list show it: its mark, its name, where it stands. */
function MachineLine({ machine, vaultEnv }: { machine: Machine; vaultEnv: string }) {
  const Icon = machine.envId === LOCAL ? LaptopIcon : ServerIcon;
  const line = needsTailscale(machine.envId) ? "Needs Tailscale" : standing(machine, vaultEnv);
  return (
    <>
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface shadow-[0_0_0_1px_var(--color-hairline)]">
        <Icon className="size-4 text-icon" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{machine.envId === LOCAL ? "This Mac" : machine.name}</span>
        {line && <span className="truncate text-[12px] text-text-muted">{line}</span>}
      </span>
    </>
  );
}

/** The dialog's box, the picked machine in it: a click drops the others below it. */
function MachinePicker({ machines, vaultEnv, value, onChange }: { machines: Machine[]; vaultEnv: string; value: string; onChange: (envId: string) => void }) {
  const current = machines.find((m) => m.envId === value);
  return (
    <BaseSelect.Root value={value} onValueChange={(next) => next !== null && onChange(next)}>
      <BaseSelect.Trigger
        aria-label="Central"
        className="flex min-h-14 w-full items-center gap-3 rounded-xl bg-card px-3 py-2 text-left outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus/50 data-popup-open:bg-hover"
      >
        {current && <MachineLine machine={current} vaultEnv={vaultEnv} />}
        <ChevronDownIcon className="size-4 shrink-0 text-icon" />
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner sideOffset={4} alignItemWithTrigger={false} className="z-50">
          <BaseSelect.Popup className={`${PANEL} w-(--anchor-width) max-w-none!`}>
            {machines.map((m) => (
              <BaseSelect.Item
                key={m.envId}
                value={m.envId}
                disabled={!(m.envId === vaultEnv || (m.online && !needsTailscale(m.envId) && (m.envId === LOCAL || !!m.address)))}
                className={`${ROW} h-auto! gap-3! py-1.5 data-disabled:opacity-50`}
              >
                <MachineLine machine={m} vaultEnv={vaultEnv} />
                <BaseSelect.ItemIndicator>
                  <CheckIcon className="size-4 shrink-0" />
                </BaseSelect.ItemIndicator>
              </BaseSelect.Item>
            ))}
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}

export function VaultDialog({ onClose }: { onClose: () => void }) {
  const v = useVault();
  const [picked, setPicked] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  useEffect(() => void refreshVault(), []);
  const vault = v.machines.find((m) => m.envId === v.vaultEnv);
  const selected = picked ?? v.vaultEnv;
  const target = selected === v.vaultEnv ? undefined : v.machines.find((m) => m.envId === selected);
  const change = () => {
    if (!target) return;
    const name = target.envId === LOCAL ? "this Mac" : target.name;
    setConfirm({
      title: `Use ${name} as Central?`,
      description: costOf(target, vault),
      // Without the machine's name, which can be longer than the dialog.
      action: "Change Central",
      // It only takes something away where accounts are removed or signed out.
      tone: vault && !(target.status?.holds && target.status.grants > 0) ? "primary" : "danger",
      onConfirm: async () => {
        await changeVault(target.envId);
        onClose();
      },
    });
  };
  return (
    <Overlay onClose={onClose} width="w-[460px]" label="Change Central">
      <DialogHeader
        onClose={onClose}
        mark={
          <span className="grid size-10 shrink-0 place-items-center rounded-[26%] bg-card">
            <LockIcon className="size-5 text-icon" />
          </span>
        }
        title="Change Central"
        subtitle="Pick a machine that stays on. Your accounts move there."
        wrap
      />
      <div className="px-4 pb-5">
        <MachinePicker machines={v.machines} vaultEnv={v.vaultEnv} value={selected} onChange={setPicked} />
      </div>
      <DialogFooter start={target?.envId === LOCAL && <span className="min-w-0 truncate text-[12px] text-text-muted">Other machines need this Mac awake</span>}>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!target || !!v.busy} onClick={change}>
          Change
        </Button>
      </DialogFooter>
      <ConfirmDialog confirm={confirm} onAsk={setConfirm} onClose={() => setConfirm(null)} />
    </Overlay>
  );
}
