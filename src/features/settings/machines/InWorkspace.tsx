import { useEffect, useState } from "react";
import { AddCard, type Way } from "../../../kit/AddCard";
import { AppRow, AppRows } from "../../../kit/AppRow";
import { AskFirst } from "../../../kit/AskFirst";
import { Empty } from "../../../kit/Empty";
import { Icon } from "../../../kit/Icon";
import { Page, PageHead } from "../../../kit/Page";
import { Spinner } from "../../../kit/Signal";
import { envOf, LOCAL } from "../../../lib/client/registry";
import { failureText } from "../../../lib/failure";
import { remotesHost } from "../../../lib/host";
import { leftKey } from "../../../lib/left";
import { PRETENDS } from "../../../lib/pretend";
import { useMachineList, useSaidHere } from "../../../state/machineList";
import { watchMachineWork } from "../../../state/machineWork";
import { goInSettings, openForWorkspace, useSettings } from "../../../state/settings";
import { putOn, usePlacesOf, type PlaceOf } from "../../../state/workspaceMachines";
import { useWorkspaces } from "../../../state/workspaces";
import { MachinePage } from "./MachinePage";
import { MachineTile } from "./MachineTile";
import { lineIn } from "./words";

/** The machines a workspace is on, in its own settings. */
export default function InWorkspace({ workspaceId }: { workspaceId: string }) {
  // As it goes, what is open is of the app’s own settings.
  const inside = useSettings((state) => (state.of === "workspace" ? state.inside : null));
  useEffect(() => watchMachineWork(), []);
  return inside === null ? <On workspaceId={workspaceId} /> : <MachinePage key={inside} id={inside} />;
}

function On({ workspaceId }: { workspaceId: string }) {
  const places = usePlacesOf(workspaceId);
  const machines = useMachineList();
  const here = useSaidHere();
  const from = useSettings((state) => state.from);
  // Put there now, until its list says so.
  const [coming, setComing] = useState<readonly string[]>([]);
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({});
  const say = (id: string, problem: string | null) => setProblems((all) => ({ ...all, [id]: problem ?? "" }));

  const isOn = ({ id, on }: PlaceOf) => on || coming.includes(id) || Boolean(problems[id]);
  const [on, others] = [places.filter(isOn), places.filter((place) => !isOn(place) && (PRETENDS || !place.unable))];
  const put = async (id: string) => {
    say(id, null);
    setComing((all) => [...all, id]);
    await putOn(workspaceId, places.find((place) => place.id === id)!, true).catch((failure: unknown) => say(id, failureText(failure)));
    setComing((all) => all.filter((one) => one !== id));
  };
  const take = async (place: PlaceOf) => {
    say(place.id, null);
    if (place.on) await putOn(workspaceId, place, false).catch((failure: unknown) => say(place.id, failureText(failure)));
  };
  const lineOf = (envId: string | null) => {
    const now = machines.find(({ id }) => id === envId);
    return now ? lineIn(now, here) : null;
  };
  // Another is set up by the app, and not by a page of the browser.
  const ways: Way[] = remotesHost() ? [{ icon: "server", name: "New machine", go: () => openForWorkspace(workspaceId, "devices", envOf(workspaceId), "new") }] : [];
  const add = others.length + ways.length > 0 && (
    <AddCard
      hint="Search machines"
      rows={others.map(({ id, envId, name, local, fixed }) => ({ id, picture: <MachineTile local={local} />, name, line: fixed ?? lineOf(envId), off: fixed !== null }))}
      ways={ways}
      onAdd={(id) => void put(id)}
    />
  );
  // The person has no other, and there is nothing to say of this one.
  const lone = places.length === 1 && on.length === 1 && on[0]!.envId === LOCAL && !on[0]!.bad ? on[0]! : null;
  return (
    <Page label="Machines" of={leftKey("settings", "machines")} lands>
      <PageHead title="Machines">{!lone && add}</PageHead>
      {lone ? (
        <Empty of="page" lead={<Icon name="laptop" />} title={here || lone.name === "This Mac" ? "Only on this computer" : `Only on ${lone.name}`}>
          {add}
        </Empty>
      ) : (
        <div className="pt-7">
          <AppRows label="Machines">
            {on.map((place) => (
              <OnRow
                key={place.id}
                workspaceId={workspaceId}
                place={place}
                now={lineOf(place.envId)}
                coming={coming.includes(place.id)}
                problem={problems[place.id] || null}
                from={from !== null && from === place.envId}
                onRemove={() => take(place)}
              />
            ))}
          </AppRows>
        </div>
      )}
    </Page>
  );
}

type OnRowProps = { workspaceId: string; place: PlaceOf; /** How the machine is, as Settings say it. */ now: string | null; coming: boolean; problem: string | null; from: boolean; onRemove: () => Promise<unknown> };

function OnRow({ workspaceId, place, now, coming, problem, from, onRemove }: OnRowProps) {
  const { envId, local, name, on, fact, bad, fixed } = place;
  const workspace = useWorkspaces((state) => state.list.find(({ id }) => id === workspaceId)?.name ?? "this workspace");
  const setting = coming || fact === "Setting up";
  const line = problem ?? (setting ? "Setting up" : ((bad ? fact : now) ?? "On"));
  return (
    <AppRow logo={<MachineTile local={local} />} name={name} line={line} bad={!setting && (bad || problem !== null)} title={line} from={from} onOpen={envId === null ? undefined : () => goInSettings(envId)}>
      {setting && (
        <span className="grid size-7 place-items-center">
          <Spinner />
        </span>
      )}
      {/* It is always on one. */}
      {!coming && (!on || fixed === null) && (
        <AskFirst icon="x" label={`Remove ${name}`} question={`Remove ${workspace} from ${name}?`} fact="What its agents are doing there stops. Its chats and files stay." yes="Remove" onYes={onRemove} />
      )}
    </AppRow>
  );
}
