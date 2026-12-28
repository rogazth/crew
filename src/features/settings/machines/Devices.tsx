import { useEffect } from "react";
import { Button } from "../../../kit/Button";
import { Page, PageHead } from "../../../kit/Page";
import { remotesHost } from "../../../lib/host";
import { leftKey } from "../../../lib/left";
import { NOBODY, useLooks } from "../../../state/looks";
import { useMachinesSeen, useSaidHere } from "../../../state/machineList";
import { watchMachineWork } from "../../../state/machineWork";
import { usePhone, usePhoneDoor, usePhoneStatus, watchPhone } from "../../../state/phone";
import { goInSettings, useSettings } from "../../../state/settings";
import { useBackToWorkspace } from "../back";
import { Looks } from "../Looks";
import { OnPhone, PHONE } from "../phone/OnPhone";
import { PhoneCard } from "../phone/PhoneCard";
import { PhoneDialog } from "../phone/PhoneDialog";
import { AddMachine } from "./AddMachine";
import { Banner } from "./Banner";
import { MachineCard } from "./MachineCard";
import { MachinePage } from "./MachinePage";
import { MakeCentral } from "./MakeCentral";

/** What is open inside it when a computer is being added. */
const NEW = "new";

/** All that is in the person's network, computers and phones, this computer first: the list, or the page of a computer. */
export default function Devices() {
  const inside = useSettings((state) => state.inside);
  const door = usePhoneDoor();
  const lookIn = usePhone((state) => state.lookIn);
  useEffect(() => watchMachineWork(), []);
  useEffect(() => (door === null || door === NOBODY ? undefined : watchPhone(door)), [door]);
  useEffect(() => lookIn?.(), [lookIn]);
  return (
    <>
      {inside === null || inside === NEW || inside === PHONE ? <Listed inside={inside} /> : <MachinePage key={inside} id={inside} />}
      <Looks />
    </>
  );
}

function Listed({ inside }: { inside: string | null }) {
  const machines = useMachinesSeen();
  const on = usePhoneStatus()?.on === true;
  const phones = usePhone((state) => state.into);
  const here = useSaidHere();
  const looked = useLooks((state) => state.look !== "real");
  const from = useSettings((state) => state.from);
  // Another is reached by the app, and not by a page of the browser.
  const able = remotesHost() !== undefined || looked;
  const lone = able && machines.length === 1;
  // One of them is the main one: what is not there yet comes first.
  const add = (
    <Button look={on ? "main" : "raised"} icon="plus" onClick={() => goInSettings(NEW)}>
      Add computer
    </Button>
  );
  return (
    <Page label="Devices" of={leftKey("settings", "devices")} lands>
      <PageHead title="Devices" {...useBackToWorkspace()}>
        {able && !lone && add}
      </PageHead>
      <div className="flex flex-col gap-3 pt-7">
        <OnPhone still={inside !== null} />
        <div role="list" aria-label="Devices" className="flex flex-col gap-3">
          {machines.map((machine) => (
            <MachineCard key={machine.id} machine={machine} here={here} from={from === machine.id} />
          ))}
          {on && phones.map((phone) => <PhoneCard key={phone.id} phone={phone} />)}
        </div>
        {lone && (
          <Banner of="computer" title="Your agents on another computer" line="They work there, and you see them here" still={inside !== null}>
            {add}
          </Banner>
        )}
      </div>
      <AddMachine open={inside === NEW} />
      <PhoneDialog open={inside === PHONE} />
      <MakeCentral />
    </Page>
  );
}
