import { useEffect, useRef, type DragEvent, type KeyboardEvent } from "react";
import { keeperOf, readConnectors, useConnectors, type Accounts } from "../../../state/connectors";
import { useMachineChoices } from "../../../state/machines";
import { holdSettings, keysBeforeSettings, settingsOpen } from "../../../state/settings";
import { useEscape } from "../../../state/subviews";
import { typeInFolders, useBrowse } from "../pages/browse";
import { typeInGithub, useGithub } from "../pages/github";
import { ConnectorsStep } from "./ConnectorsStep";
import { createWorkspace, drop, goInside, goToStep, leaveDraft, leaveName, nameOf, showPage, sourceEnv, useDraft } from "./draft";
import { FilesStep } from "./FilesStep";
import { Foot } from "./Foot";
import { NameStep } from "./NameStep";
import { isMaking } from "./open";
import "./new.css";

/** How long the accounts still being read are waited for, before going on without the question about them. */
const WAIT_MS = 800;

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

/** Goes back: out of a list to add from, once nothing is looked for in it, then to the question before, and out of the first one. */
function goBack(escape: boolean) {
  const { page, step } = useDraft.getState();
  if (escape && page === "github" && useGithub.getState().query) return typeInGithub("");
  if (escape && page === "folders" && useBrowse.getState().query) return typeInFolders("");
  if (page) return showPage(null);
  if (step === "name") return leaveDraft();
  goToStep(step === "connectors" ? "files" : "name");
}

/** A workspace, asked for one question at a time over the window, while the sidebar draws it (shell/MakingSide.tsx). Only its name is needed. */
export default function NewWorkspacePage({ leaving }: { leaving: boolean }) {
  const sheet = useRef<HTMLElement>(null);
  const step = useDraft((state) => state.step);
  const page = useDraft((state) => state.page);
  const stage = useDraft((state) => state.stage);
  const choices = useMachineChoices();
  const envId = useDraft((state) => sourceEnv(state, choices));
  const accounts = useConnectors((state) => state[keeperOf(envId)]);
  useEffect(() => void readConnectors(envId), [envId]);
  const settled = useDraft((state) => state.asks);
  // On the first question it is what is known so far.
  const asks = step === "name" ? !accounts || askAbout(accounts) : (settled ?? false);

  const go = () => {
    const draft = useDraft.getState();
    if (draft.stage === "made") return goInside();
    if (draft.stage !== "draft" || !nameOf(draft).trim()) return;
    if (draft.step === "name") goPastName(keeperOf(envId));
    // From a list to add from too: it is part of the question about files.
    else if (draft.step === "files" && draft.asks) goToStep("connectors");
    else void createWorkspace();
  };

  useEscape(
    () => !leaving,
    () => stage === "draft" && goBack(true),
  );
  useEffect(
    () =>
      holdSettings(() => {
        leaveDraft();
        // It asks, or it has gone.
        return isMaking();
      }),
    [],
  );
  // Left without making one, the keys go back to where they were.
  useEffect(() => () => void requestAnimationFrame(() => settingsOpen() || (document.activeElement === document.body && keysBeforeSettings()?.focus({ preventScroll: true }))), []);

  // Enter goes on where nothing else takes it, and with ⌘ it creates from anywhere.
  const press = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing || !sheet.current?.contains(event.target as Node)) return;
    const now = event.metaKey || event.ctrlKey;
    if (!now && event.target instanceof HTMLButtonElement) return;
    event.preventDefault();
    if (now && stage === "draft") void createWorkspace();
    else go();
  };
  const drag = {
    onDragOver: (event: DragEvent) => event.preventDefault(),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      void drop(event.dataTransfer);
    },
  };

  return (
    <main ref={sheet} aria-label="New workspace" className="win-settings" data-leaving={leaving || undefined} inert={leaving} onKeyDownCapture={(event) => (event.metaKey || event.ctrlKey) && press(event)} onKeyDown={press} {...drag}>
      <div className="win-strip" />
      <div className="making">
        <div className="making-stage">
          {step === "name" && <NameStep />}
          {step === "files" && <FilesStep envId={envId} page={page} />}
          {step === "connectors" && <ConnectorsStep accounts={accounts} />}
          <Foot asks={asks} onBack={() => goBack(false)} onGo={go} />
        </div>
      </div>
    </main>
  );
}
