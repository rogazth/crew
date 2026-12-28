import { useSyncExternalStore } from "react";
import { PagePart } from "../../../kit/Page";
import { sayCut } from "../../../kit/sayCut";
import { Spinner } from "../../../kit/Signal";
import { linkOf, subscribeLinks } from "../../../lib/client/registry";
import { useMachineList, type MachineNow } from "../../../state/machineList";
import { useProviders } from "../../../state/providerAccounts";
import { MachineTile } from "../machines/MachineTile";

type OnMachinesProps = { provider: string; /** Its command, which each machine needs. */ binary: string };

/** The person's machines, and whether an agent of it can run on each. */
export function OnMachines({ provider, binary }: OnMachinesProps) {
  const machines = useMachineList();
  const sending = useProviders((state) => state.sending.includes(provider));
  const has = useProviders((state) => state.accounts.some((account) => account.provider === provider && !account.out));
  const on = useProviders((state) => state.on);
  const isIn = (id: string) => has && (on === null || (on[provider]?.includes(id) ?? false));
  return (
    <PagePart name="Machines">
      <div role="list" aria-label="Machines" className="grid grid-cols-[minmax(0,1fr)] gap-3 @min-[440px]:grid-cols-2 @min-[680px]:grid-cols-3">
        {machines.map((machine) => (
          <MachineLine key={machine.id} machine={machine} binary={binary} sending={sending && has} signedIn={isIn(machine.id)} />
        ))}
      </div>
    </PagePart>
  );
}

function MachineLine({ machine: { id, name, local, standing, how }, binary, sending, signedIn }: { machine: MachineNow; binary: string; sending: boolean; signedIn: boolean }) {
  const installed = useSyncExternalStore(subscribeLinks, () => linkOf(id)?.info?.installed.includes(binary));
  const goes = standing === "connecting" || (standing === "on" && installed && sending);
  const says = standing !== "on" ? how : installed === undefined ? null : !installed ? "Not installed" : sending ? "Syncing" : signedIn ? "Ready" : "Installed";
  return (
    <div role="listitem" className="flex min-w-0 items-center gap-3 rounded-r3 bg-card p-3 shadow-lift">
      <span className="flex-none [--card:var(--raised)]">
        <MachineTile local={local} off={standing === "off"} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span onPointerEnter={(event) => sayCut(event.currentTarget)} className="truncate font-medium text-t1">
          {name}
        </span>
        <span className="min-h-4 truncate text-label text-t3">{says}</span>
      </span>
      {goes && <Spinner />}
    </div>
  );
}
