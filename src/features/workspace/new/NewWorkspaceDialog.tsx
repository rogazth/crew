import { useEffect } from "react";
import { Dialog } from "../../../kit/Dialog";
import { dropZone } from "../../../kit/drop";
import { NO_ASKS } from "../../../kit/noAsks";
import { StepBars, StepStage } from "../../../kit/Steps";
import { keeperOf, readConnectors, useConnectors, type Accounts } from "../../../state/connectors";
import { useMachineChoices } from "../../../state/machines";
import { typeInFolders, useBrowse } from "../pages/browse";
import { escapeInside } from "../pages/inside";
import { DROP_FOLDER } from "../pages/words";
import { ConnectorsStep } from "./ConnectorsStep";
import { ContextStep } from "./ContextStep";
import { createWorkspace, drop, goInside, goToStep, leaveDraft, leaveName, nameOf, showPage, sourceEnv, useDraft, wentInside, type Step } from "./draft";
import { Foot } from "./Foot";
import { Made } from "./Made";
import { NameStep } from "./NameStep";
import { isMaking } from "./open";
import { usePageAct } from "./pageAct";

/** How long the accounts still being read are waited for, before going on without the question about them. */
const WAIT_MS = 800;

const STEPS: readonly { id: Step; name: string }[] = [
  { id: "name", name: "Name" },
  { id: "context", name: "Context" },
  { id: "connectors", name: "Connectors" },
];

/** Nothing to decide with none signed in; what kept them from being read is for that question to say. */
const askAbout = (accounts: Accounts | undefined) => accounts !== undefined && (accounts.list.length > 0 || Boolean(accounts.problem));

function goPastName(keeper: string) {
  const on = (accounts: Accounts | undefined) => {
    const draft = useDraft.getState();
    if (draft.step === "name" && draft.stage === "draft" && nameOf(draft).trim() && isMaking()) leaveName(askAbout(accounts));
  };
  const read = useConnectors.getState()[keeper];
  if (read) return on(read);
  const done = () => {
    clearTimeout(late);
    stop();
    on(useConnectors.getState()[keeper]);
  };
  const late = setTimeout(done, WAIT_MS);
  const stop = useConnectors.subscribe((state) => state[keeper] && done());
}

/** Out of all of it. Escape goes first out of a list to add from, once nothing is looked for in it. */
function leave(escape: boolean) {
  const { page, stage } = useDraft.getState();
  if (!escape || !page || stage !== "draft") return leaveDraft();
  if (page === "repository" && escapeInside()) return;
  if (page === "folders" && useBrowse.getState().query) return typeInFolders("");
  showPage(null);
}

/** A workspace, made one question at a time. Only its name is needed. */
export default function NewWorkspaceDialog({ open, stays }: { open: boolean; /** There is no workspace to go back to. */ stays: boolean }) {
  const { step, page, stage, back, problem } = useDraft();
  const choices = useMachineChoices();
  const envId = useDraft((state) => sourceEnv(state, choices));
  const accounts = useConnectors((state) => state[keeperOf(envId)]);
  useEffect(() => {
    if (open) void readConnectors(envId);
  }, [open, envId]);
  const settled = useDraft((state) => state.asks);
  // On the first question it is what is known so far.
  const asks = step === "name" ? !accounts || askAbout(accounts) : (settled ?? false);
  const steps = asks ? STEPS : STEPS.slice(0, 2);
  const at = steps.findIndex(({ id }) => id === step);
  const last = at === steps.length - 1;
  const done = stage === "made" && problem === null;
  const act = usePageAct(envId);

  const go = () => {
    const draft = useDraft.getState();
    if (draft.stage === "made") return goInside();
    if (draft.stage !== "draft" || !nameOf(draft).trim()) return;
    if (draft.step === "name") goPastName(keeperOf(envId));
    else if (last) void createWorkspace();
    else goToStep("connectors");
  };

  const submit = () => {
    if (stage !== "draft") return go();
    if (!page) return void createWorkspace();
    if (act) return act.go?.();
    // One that has its own way on: the form that is being filled, or the button that has the keys.
    const at = document.activeElement;
    const form = at?.closest("form");
    if (form) form.requestSubmit();
    else if (at instanceof HTMLButtonElement) at.click();
  };

  useEffect(() => {
    if (!open) return;
    const keeper = keeperOf(envId);
    // Its context is where it is seen, and it may have named the workspace.
    return dropZone(document.body, {
      takes: (load) => {
        if (load.is === "own" || useDraft.getState().stage !== "draft") return null;
        const image = load.types.some((type) => type.startsWith("image/"));
        return { ...(image ? { as: "all", art: "image", says: "Drop the image to use it as the picture" } : DROP_FOLDER), spot: document.querySelector("[role=dialog][aria-modal=true]") };
      },
      drop: (_, __, brought) => void drop(brought!).then((added) => added && useDraft.getState().step === "name" && goPastName(keeper)),
    });
  }, [open, envId]);

  return (
    <Dialog
      open={open}
      label="New workspace"
      width={520}
      tall={480}
      head={<StepBars steps={steps.map(({ name }) => name)} now={done ? steps.length : at} onGo={stage === "draft" ? (to) => goToStep(steps[to]!.id) : null} />}
      foot={<Foot last={last} act={act} onBack={() => goToStep(steps[at - 1]!.id)} onGo={go} />}
      onSubmit={submit}
      onLeave={stays ? null : leave}
      asks={NO_ASKS}
      goesOn={wentInside}
    >
      <StepStage of={done ? "made" : (page ?? step)} back={back && !done}>
        {done ? <Made /> : step === "name" ? <NameStep onGo={go} /> : step === "context" ? <ContextStep envId={envId} page={page} act={act} /> : <ConnectorsStep accounts={accounts} />}
      </StepStage>
    </Dialog>
  );
}
