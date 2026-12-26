import { Popover } from "@base-ui/react/popover";
import { useRef, useState } from "react";
import { Asking } from "../../../kit/Asking";
import { Button } from "../../../kit/Button";
import { Card, CardRow } from "../../../kit/Card";
import { Page, PageHead } from "../../../kit/Page";
import { PopCard } from "../../../kit/PopCard";
import { Spinner } from "../../../kit/Signal";
import { Switch } from "../../../kit/Switch";
import { failureText } from "../../../lib/failure";
import { putOn, usePlacesOf, type PlaceOf } from "../../../state/workspaceMachines";

/** The machines a workspace is on. With only one there is nothing to turn. */
export function Machines({ workspaceId }: { workspaceId: string }) {
  const places = usePlacesOf(workspaceId);
  return (
    <Page label="Machines">
      <PageHead title="Machines" />
      <Card className="mt-5" role="list" aria-label="Machines">
        {places.map((place) => (
          <MachineRow key={place.id} workspaceId={workspaceId} place={place} alone={places.length === 1} />
        ))}
      </Card>
    </Page>
  );
}

function MachineRow({ workspaceId, place, alone }: { workspaceId: string; place: PlaceOf; alone: boolean }) {
  const { local, name, on, fact, bad, fixed } = place;
  const row = useRef<HTMLSpanElement>(null);
  const [asking, setAsking] = useState(false);
  // What was asked for, until it is done.
  const [wanted, setWanted] = useState<boolean | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const turn = async (next: boolean) => {
    setAsking(false);
    setProblem(null);
    setWanted(next);
    await putOn(workspaceId, place, next).catch((failure: unknown) => setProblem(failureText(failure)));
    setWanted(null);
  };
  return (
    <CardRow role="listitem" lead={local ? "laptop" : "server"} name={name} fact={problem ?? fact} bad={bad || problem !== null} title={problem ?? undefined}>
      {!alone && (
        <span ref={row} title={fixed ?? undefined} className="flex items-center gap-3">
          {(wanted !== null || fact === "Setting up") && <Spinner />}
          {/* What its agents are doing there stops, so it asks before. */}
          <Switch label={name} on={wanted ?? on} disabled={fixed !== null || wanted !== null} onChange={(next) => (next ? void turn(true) : setAsking(true))} />
        </span>
      )}
      <Popover.Root open={asking} onOpenChange={setAsking}>
        <PopCard label={`Remove from ${name}?`} anchor={row} align="end">
          <Asking question={`Remove from ${name}?`} fact="What its agents are doing there stops. Its chats and files stay.">
            <Popover.Close render={<Button small look="quiet" />}>Cancel</Popover.Close>
            <Button small onClick={() => void turn(false)}>
              <span className="text-bad">Remove</span>
            </Button>
          </Asking>
        </PopCard>
      </Popover.Root>
    </CardRow>
  );
}
