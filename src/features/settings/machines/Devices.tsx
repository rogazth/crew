import { useEffect } from "react";
import { Button } from "../../../kit/Button";
import { Page, PageHead } from "../../../kit/Page";
import { remotesHost } from "../../../lib/host";
import { leftKey } from "../../../lib/left";
import { isPhoneId, phoneTrouble } from "../../../lib/phones";
import { NOBODY, useLooks } from "../../../state/looks";
import { useMachinesSeen, useSaidHere } from "../../../state/machineList";
import { watchMachineWork } from "../../../state/machineWork";
import { watchPhone } from "../../../state/phone";
import { usePhoneDoor, usePhones, watchTailnet } from "../../../state/phones";
import { goInSettings, useSettings } from "../../../state/settings";
import { useBackToWorkspace } from "../back";
import { Looks } from "../Looks";
import { PhoneArt } from "../phone/PhoneArt";
import { PhoneCard } from "../phone/PhoneCard";
import { PhonePage } from "../phone/PhonePage";
import { AddMachine } from "./AddMachine";
import { MachineCard } from "./MachineCard";
import { MachinePage } from "./MachinePage";
import { NEW, NEW_PHONE } from "./newOnes";

/** All that is in the person's network, computers and phones, this computer first: the list, or the page of one. */
export default function Devices() {
  const inside = useSettings((state) => state.inside);
  const door = usePhoneDoor();
  useEffect(() => watchMachineWork(), []);
  useEffect(() => watchTailnet(), []);
  useEffect(() => (door === null || door === NOBODY ? undefined : watchPhone(door)), [door]);
  const fresh = inside === NEW || inside === NEW_PHONE;
  return (
    <>
      {inside === null || fresh ? <Listed adding={fresh} phone={inside === NEW_PHONE} /> : isPhoneId(inside) ? <PhonePage key={inside} id={inside} /> : <MachinePage key={inside} id={inside} />}
      <Looks />
    </>
  );
}

function Listed({ adding, phone }: { adding: boolean; phone: boolean }) {
  const machines = useMachinesSeen();
  const { phones, known, status } = usePhones();
  const here = useSaidHere();
  const looked = useLooks((state) => state.look !== "real");
  const from = useSettings((state) => state.from);
  // Another is reached by the app, and not by a page of the browser.
  const able = remotesHost() !== undefined || looked;
  const lone = able && known && machines.length === 1 && phones.length === 0;
  const trouble = status ? phoneTrouble(status) : null;
  const add = (
    <Button look="main" icon="plus" onClick={() => goInSettings(NEW)}>
      Add device
    </Button>
  );
  return (
    <Page label="Devices" of={leftKey("settings", "devices")} lands>
      <PageHead title="Devices" {...useBackToWorkspace()}>
        {able && !lone && add}
      </PageHead>
      <div className="pt-7">
        <div role="list" aria-label="Devices" className="flex flex-col gap-3">
          {machines.map((machine) => (
            <MachineCard key={machine.id} machine={machine} here={here} from={from === machine.id} />
          ))}
          {phones.map((one) => (
            <PhoneCard key={one.id} phone={one} trouble={trouble} from={from === one.id} />
          ))}
        </div>
      </div>
      {lone && (
        <div className="flex flex-col items-center px-2 pt-12 text-center">
          <PhoneArt machines={machines} />
          <h2 className="mt-7 font-medium text-pretty text-t1">Add your phone or another computer</h2>
          <p className="mt-1 mb-5 max-w-72 text-label text-pretty text-t3">They share your chats over Tailscale, your private network</p>
          {add}
        </div>
      )}
      <AddMachine open={adding} phone={phone} />
    </Page>
  );
}
