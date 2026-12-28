import { useEffect, useState } from "react";
import { Button } from "../../../kit/Button";
import { MidPage } from "../../../kit/Empty";
import { Page, PageHead } from "../../../kit/Page";
import { LOCAL } from "../../../lib/client/registry";
import { leftKey } from "../../../lib/left";
import { useCan } from "../../../state/machineCan";
import { useKeeper, useMachinesSeen } from "../../../state/machineList";
import { isHere, machineName } from "../../../state/machines";
import { setUpPhone, usePhone, watchPhone } from "../../../state/phone";
import { NOBODY, useLooks } from "../../../state/looks";
import { useSettings } from "../../../state/settings";
import { Looks } from "../Looks";
import { PhoneArt } from "./PhoneArt";
import { PhoneIsOn } from "./PhoneIsOn";
import { PhoneSteps } from "./PhoneSteps";

/** The person's chats and machines on their phone: what it gives, the steps to it, and how it is once it is on. It is of all their machines, so the
 *  one that serves it (their Central) is only named where something has to be done on it. */
export default function Phone() {
  const looked = useLooks((state) => state.look !== "real");
  const keeper = useKeeper();
  const envId = looked ? NOBODY : keeper;
  return (
    <Page label="Phone" of={leftKey("settings", "phone")} lands>
      {envId ? <Of key={envId} envId={envId} /> : <PageHead title="Phone" />}
      <Looks />
    </Page>
  );
}

function Of({ envId }: { envId: string }) {
  useEffect(() => (envId === NOBODY ? undefined : watchPhone(envId)), [envId]);
  const status = usePhone((state) => state.of[envId]);
  const setting = usePhone((state) => state.setting === envId);
  const able = useCan("phone_status", envId);
  const on = useWhere(envId);
  if (!able) return <TooOld envId={envId} />;
  if (!status)
    return <PageHead title="Phone" />;
  if (setting || (status.on && !status.ready)) return <PhoneSteps envId={envId} status={status} on={on} />;
  return status.on ? <PhoneIsOn envId={envId} status={status} /> : <Off envId={envId} problem={status.problem} />;
}

/** Where something has to be done, for a person: this computer, or the name of the one that serves it. */
function useWhere(envId: string): string {
  const [here, setHere] = useState(true);
  useEffect(() => {
    let left = false;
    void isHere(LOCAL).then((is) => !left && setHere(is));
    return () => void (left = true);
  }, []);
  return envId === NOBODY || (envId === LOCAL && here) ? "this computer" : machineName(envId);
}

/** Before there is any: what it gives, and the way to it. */
function Off({ envId, problem }: { envId: string; problem: string | null }) {
  const machines = useMachinesSeen();
  return (
    <>
      <PageHead title="Phone" />
      <MidPage>
        <div className="pointer-events-auto flex max-w-full flex-col items-center px-6 text-center">
          <PhoneArt machines={machines} />
          <h2 className="mt-7 font-medium text-pretty text-t1">Your chats and all your machines on your phone</h2>
          <p className="mt-1 max-w-72 text-label text-pretty text-t3">Over Tailscale, your private network. Nobody else gets in.</p>
          {problem && (
            <p role="alert" className="mt-3 max-w-90 text-label wrap-anywhere text-bad select-text">
              {problem}
            </p>
          )}
          <Button look="main" className="mt-5" onClick={() => setUpPhone(envId)}>
            {problem ? "Try again" : "Set up"}
          </Button>
        </div>
      </MidPage>
    </>
  );
}

/** Its Crew is from before phones. */
function TooOld({ envId }: { envId: string }) {
  const machines = useMachinesSeen();
  return (
    <>
      <PageHead title="Phone" />
      <MidPage>
        <div className="pointer-events-auto flex max-w-full flex-col items-center px-6 text-center">
          <PhoneArt machines={machines} />
          <h2 className="mt-7 font-medium text-pretty text-t1">Update {machineName(envId)} to use your phone</h2>
          <Button className="mt-5" onClick={() => useSettings.setState({ section: "machines", inside: envId, from: null })}>
            Open {machineName(envId)}
          </Button>
        </div>
      </MidPage>
    </>
  );
}
