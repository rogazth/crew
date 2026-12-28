import { useEffect } from "react";
import { Button } from "../../../kit/Button";
import { Page, PageHead } from "../../../kit/Page";
import { remotesHost } from "../../../lib/host";
import { leftKey } from "../../../lib/left";
import { NOBODY, useLooks } from "../../../state/looks";
import { useMachinesSeen, useSaidHere } from "../../../state/machineList";
import { watchMachineWork } from "../../../state/machineWork";
import { usePhoneDoor, usePhoneStatus, watchPhone } from "../../../state/phone";
import { goInSettings, useSettings } from "../../../state/settings";
import { useTailscaleLack, watchTailscaleHere } from "../../../state/tailscaleHere";
import { useBackToWorkspace } from "../back";
import { Looks } from "../Looks";
import { OnPhone, PHONE } from "../phone/OnPhone";
import { PhoneDialog } from "../phone/PhoneDialog";
import { AddMachine } from "./AddMachine";
import { MachineCard } from "./MachineCard";
import { MachinePage } from "./MachinePage";
import { MakeCentral } from "./MakeCentral";
import { WithoutTailscale } from "./WithoutTailscale";

/** What is open inside it when a computer is being added. */
const NEW = "new";

/** The person's computers, this one first, and their chats on their phone: the list, or the page of a computer. */
export default function Devices() {
  const inside = useSettings((state) => state.inside);
  const door = usePhoneDoor();
  useEffect(() => watchMachineWork(), []);
  useEffect(() => watchTailscaleHere(), []);
  useEffect(() => (door === null || door === NOBODY ? undefined : watchPhone(door)), [door]);
  return (
    <>
      {inside === null || inside === NEW || inside === PHONE ? <Listed inside={inside} /> : <MachinePage key={inside} id={inside} />}
      <Looks />
    </>
  );
}

function Listed({ inside }: { inside: string | null }) {
  const lack = useTailscaleLack();
  const machines = useMachinesSeen();
  const on = usePhoneStatus()?.on === true;
  const here = useSaidHere();
  const looked = useLooks((state) => state.look !== "real");
  const from = useSettings((state) => state.from);
  // Another is reached by the app, and not by a page of the browser.
  const able = lack === "nothing" && (remotesHost() !== null || looked);
  return (
    <Page label="Devices" of={leftKey("settings", "devices")} lands>
      <PageHead title="Devices" {...useBackToWorkspace()}>
        {/* One button of the page is the main one: the phone's, until it is on. */}
        {able && (
          <Button look={on ? "main" : "raised"} icon="plus" onClick={() => goInSettings(NEW)}>
            Add computer
          </Button>
        )}
      </PageHead>
      {(lack === "missing" || lack === "signedOut") && <WithoutTailscale lack={lack} />}
      {lack === "nothing" && (
        <div className="flex flex-col gap-3 pt-7">
          <OnPhone still={inside !== null} />
          <div role="list" aria-label="Computers" className="flex flex-col gap-3">
            {machines.map((machine) => (
              <MachineCard key={machine.id} machine={machine} here={here} from={from === machine.id} />
            ))}
          </div>
        </div>
      )}
      <AddMachine open={able && inside === NEW} />
      <PhoneDialog open={lack === "nothing" && inside === PHONE} />
      <MakeCentral />
    </Page>
  );
}
