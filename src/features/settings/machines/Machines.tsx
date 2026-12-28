import { useEffect } from "react";
import { Button } from "../../../kit/Button";
import { Page, PageHead } from "../../../kit/Page";
import { leftKey } from "../../../lib/left";
import { remotesHost } from "../../../lib/host";
import { useMachinesSeen, useSaidHere } from "../../../state/machineList";
import { useLooks } from "../../../state/looks";
import { watchMachineWork } from "../../../state/machineWork";
import { goInSettings, useSettings } from "../../../state/settings";
import { useBackToWorkspace } from "../back";
import { Looks } from "../Looks";
import { AddMachine } from "./AddMachine";
import { MachinePage } from "./MachinePage";
import { MachineCard } from "./MachineCard";

/** What is open inside, when it is not a machine by its id. */
const NEW = "new";

/** The person's machines, this one first: the list, or the page of one. */
export default function Machines() {
  const inside = useSettings((state) => state.inside);
  useEffect(() => watchMachineWork(), []);
  return (
    <>
      {inside !== null && inside !== NEW ? <MachinePage key={inside} id={inside} /> : <Listed adding={inside === NEW} />}
      <Looks />
    </>
  );
}

function Listed({ adding }: { adding: boolean }) {
  const machines = useMachinesSeen();
  const here = useSaidHere();
  const looked = useLooks((state) => state.look !== "real");
  const from = useSettings((state) => state.from);
  return (
    <Page label="Machines" of={leftKey("settings", "machines")} lands>
      <PageHead title="Machines" {...useBackToWorkspace()}>
        {/* Another is reached by the app, and not by a page of the browser. */}
        {(remotesHost() || looked) && (
          <Button look="main" icon="plus" onClick={() => goInSettings(NEW)}>
            Add machine
          </Button>
        )}
      </PageHead>
      <div className="pt-7">
        <div role="list" aria-label="Machines" className="flex flex-col gap-3">
          {machines.map((machine) => (
            <MachineCard key={machine.id} machine={machine} here={here} from={from === machine.id} />
          ))}
        </div>
      </div>
      <AddMachine open={adding} />
    </Page>
  );
}
