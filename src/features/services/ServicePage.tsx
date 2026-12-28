import { useEffect, useState } from "react";
import { EditPage } from "../../kit/EditPage";
import { envOf } from "../../lib/client/registry";
import { goesOut } from "../../lib/links";
import { openUrl } from "../../lib/host";
import { BLANK_SERVICE, formOfService, serviceProblem, serviceSaid, specChanges, specOf, type ServiceForm } from "../../lib/services";
import { savingOf } from "../../state/attempts";
import { useAway } from "../../state/away";
import { openPage } from "../../state/links";
import { isOffIn } from "../../state/machineLists";
import { machineName } from "../../state/machines";
import { commandRun, createService, leaveServiceEdit, saveService, useServices, useServicesAsked } from "../../state/services";
import { NEW, placeLeft, savedInside, useInside } from "../../state/subviews";
import type { TabSide } from "../../state/tabs";
import { Outputs } from "./Outputs";
import { RunControl } from "./RunControl";
import { liveSpots, useRunProblem, useSpots } from "./runs";
import { ServiceFields } from "./ServiceFields";

type PageProps = { workspaceId: string; side: TabSide };

/** One that is not made yet: it is on no list until it is. */
export function ServiceDraft({ workspaceId, side }: PageProps) {
  const { edit, visit, asking, back, onStay, onDiscard, type } = useInside<ServiceForm>(workspaceId, "services", side);
  const machines = useServices((state) => state.lists[workspaceId]) ?? [];
  const on = machines.filter(({ state }) => state !== "off");
  const [chosen, setChosen] = useState(() => envOf(workspaceId));
  const envId = on.some((machine) => machine.envId === chosen) ? chosen : (on[0]?.envId ?? chosen);
  const draft = `${NEW} ${visit}`;
  const problem = useServicesAsked((state) => state.problems[draft]);
  const form = edit?.now ?? BLANK_SERVICE;
  useEffect(() => () => leaveServiceEdit(draft), [draft]);
  return (
    <EditPage
      title="New service"
      of={placeLeft(workspaceId, "services", NEW)}
      back={{ name: "Services", go: back }}
      saveProblem={problem}
      editing
      ready={serviceProblem(form) === null}
      onSave={async () => {
        const made = await createService(workspaceId, envId, draft, specOf(form));
        if (!made) return;
        savedInside(workspaceId, "services", visit, made, form);
        void commandRun(made, null, "start");
      }}
      question="Discard this service?"
      asking={asking}
      onCancel={back}
      onStay={onStay}
      onDiscard={onDiscard}
      form={
        <ServiceFields
          isNew
          form={form}
          locked={false}
          machine={machines.length > 1 ? { value: envId, options: on.map((machine) => ({ value: machine.envId, label: machineName(machine.envId) })), onChange: setChosen } : null}
          onType={(typed) => type(BLANK_SERVICE, typed)}
        />
      }
    />
  );
}

export function ServicePage({ id, workspaceId, side }: PageProps & { id: string }) {
  const { edit, visit, asking, back, onUndo, onStay, onDiscard, type } = useInside<ServiceForm>(workspaceId, "services", side);
  const service = useServices((state) => state.rows[id]!);
  const machines = useServices((state) => state.lists[workspaceId]);
  const saving = savingOf(id);
  const unsaved = useServicesAsked((state) => state.problems[saving]);
  const inRun = useRunProblem(service);
  const spots = useSpots(service);
  /** When each run that is up had started as its command was changed under it. */
  const [stale, setStale] = useState<readonly (number | null)[]>([]);
  const { name, envId } = service;
  const editing = edit !== null;
  useEffect(() => (editing ? () => leaveServiceEdit(saving) : undefined), [editing, saving]);
  const off = isOffIn(machines, envId);
  const away = useAway(off ? [envId] : []);
  const base = formOfService(service);
  const live = liveSpots(spots);
  const url = live.length === 1 ? live[0]!.run?.url : null;
  const said = serviceSaid(spots, (place) => spots.find((spot) => spot.place === place)?.name ?? "");
  const starts = () => live.map(({ run }) => run?.startedAt ?? null);
  return (
    <EditPage
      title={name}
      of={placeLeft(workspaceId, "services", id)}
      back={{ name: "Services", go: back }}
      fact={
        away ?? (
          <span className={said.failed ? "text-bad" : ""}>
            {said.text}
            {machines && machines.length > 1 && ` on ${machineName(envId)}`}
            {url && (
              <>
                {" at "}
                <button type="button" className="rounded-r1 text-t2 underline decoration-[var(--faint)] underline-offset-2 hover:text-t1" onClick={(event) => (goesOut(event) ? void openUrl(url) : openPage(workspaceId, url, "right", envId))}>
                  {url.replace(/^https?:\/\//, "").replace(/\/$/, "")}
                </button>
              </>
            )}
          </span>
        )
      }
      problem={inRun}
      saveProblem={unsaved}
      saveNotice={starts().some((at) => at !== null && stale.includes(at)) ? "Restart it to use your changes" : null}
      editing={editing}
      ready={!off && edit !== null && serviceProblem(edit.now) === null}
      onSave={async () => {
        if (!edit) return;
        const changes = specChanges(edit.was, edit.now);
        if (!(await saveService(id, changes))) return;
        savedInside(workspaceId, "services", visit, id, edit.now);
        if (changes.command !== undefined || changes.cwd !== undefined || changes.env) setStale(starts());
      }}
      question="Discard your changes?"
      asking={asking}
      onCancel={onUndo}
      onStay={onStay}
      onDiscard={onDiscard}
      form={<ServiceFields isNew={false} form={edit?.now ?? base} locked={off} machine={null} onType={(typed) => type(base, typed)} />}
      // A machine that is off has nothing to be read from.
      under={!off && <Outputs service={service} spots={spots} held={editing} />}
    >
      <RunControl service={service} disabled={off} held={editing} page />
    </EditPage>
  );
}
