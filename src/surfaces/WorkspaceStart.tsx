// A workspace with no tab open is a new session's first
// screen: a mark and a line, then the composer. Sending is
// what creates the session, with the text as its first message.
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useDraft } from "../hooks/useDraft";
import { CrewGlyph } from "../chrome/CrewGlyph";
import { useEnvOf } from "../hooks/useEnvLinks";
import { useOffStart } from "../hooks/useOff";
import { useMachineSetup, useStartMachines } from "../hooks/useStartMachine";
import { useStartSend, type Asked } from "../hooks/useStartSend";
import { fileJobs } from "../lib/uploadJobs";
import { useDefaultAgent } from "../hooks/useDefaultAgent";
import { useProjectFiles } from "../hooks/useProjectFiles";
import { linkMentions, mentionedAgents, mentionedTrees, treeMentions } from "../lib/agentMentions";
import { effortsOf, fastChoice, fitChoice, pickProvider, providerOf, type AgentChoice } from "../lib/providers";
import type { CommandEntry } from "../lib/protocol";
import type { Session } from "../lib/types";
import { MachineFact } from "./chat/MachineFact";
import { WorktreeFact, type Place } from "./chat/panePlace";
import { pickFiles } from "../lib/api";
import { attachedFrom } from "../lib/attachments";
import type { AttachedFile } from "../lib/blocks";
import { startDraftKey } from "../lib/drafts";
import { LOCAL } from "../lib/client/route";
import type { EnvLink } from "../lib/client/registry";
import { pickStart } from "../lib/client/registry";
import { SendButton } from "./chat/ComposerParts";
import { SetupClip } from "./chat/SetupClip";
import { StartStatus } from "./chat/StartStatus";
import { NotHereRow } from "./chat/NotHereRow";
import { OffRow } from "./chat/OffRow";
import type { PromptHandle } from "./chat/PromptEditor";
import { PromptWell } from "./chat/PromptWell";
import { EmptyHead, IntroWaysFrame } from "./chat/SessionIntro";
import { useRepoTrees } from "./chat/where";

/** Puts the caret in the composer, so the sidebar's New session lands where typing starts. */
export function focusWorkspaceStart() {
  document.querySelector<HTMLElement>("[data-workspace-start] .cm-content")?.focus();
}

const NO_AGENTS: readonly Session[] = [];

const action = (name: string, description: string): CommandEntry => ({ name, description, kind: "crew" }) as CommandEntry;
const ACTIONS = {
  model: action("model", "Change the model"),
  effort: action("effort", "Change how hard it thinks"),
  access: action("access", "Change what it may do without asking"),
  fast: action("fast", "Turn fast mode on or off"),
};
const offered = new Map<string, CommandEntry[]>();

/** What a `/` offers before any session exists: Crew's own actions on the chips. A provider's commands need its CLI running. */
function startActions(fast: boolean, efforts: boolean): CommandEntry[] {
  const key = `${fast}:${efforts}`;
  // The same list for the same chips: the composer keys its menu on it.
  const list = offered.get(key) ?? [ACTIONS.model, ...(efforts ? [ACTIONS.effort] : []), ACTIONS.access, ...(fast ? [ACTIONS.fast] : [])];
  offered.set(key, list);
  return list;
}

export type { Asked };

/**
 * The first screen of anything with no tab open, Home and a workspace alike:
 * a title and badges, the composer, then Home's ways in. Each caller brings
 * its own badges and ways; sending is what creates the session. What is being
 * written is the workspace's draft: it is here again after another workspace
 * or a tab was on screen, and after a reload.
 */
export function StartScreen({
  workspaceId,
  title,
  facts,
  ways,
  cwd,
  indexFiles = true,
  rememberPick = false,
  agents = NO_AGENTS,
  off = null,
  onPickMachine,
  onOpenTerminal,
  onAsk,
}: {
  /** Whose start screen this is: its draft is kept under it. */
  workspaceId: string;
  title: string;
  facts: ReactNode;
  /** The ways in under the composer (Home's); none, the band stays empty. */
  ways?: ReactNode;
  /** The folder a new session will run in: what `@` reads files from. */
  cwd: string | null;
  /** Whether `@` searches an index of the folder, which only a project is worth; folders are always listed. */
  indexFiles?: boolean;
  /** A pick on the chips becomes the preferred agent, as Home's does; elsewhere it is for the next session only. */
  rememberPick?: boolean;
  /** The workspace's bots and sessions, which `@` names alongside its worktrees. */
  agents?: readonly Session[];
  /** The machine it would start on while that is off: a line that says so stands in for the composer. */
  off?: EnvLink | null;
  /** A machine was picked for the next session; absent, the pick is only remembered. */
  onPickMachine?: ((envId: string) => void) | undefined;
  /** A terminal in this workspace on a machine, where what it lacks is put right. */
  onOpenTerminal?: ((envId: string) => void) | undefined;
  /** A new session on `envId` with `text` as its first message, in what the chips say. */
  onAsk: (text: string, choice: AgentChoice, files: AttachedFile[], envId: string) => Asked;
}) {
  const envId = useEnvOf(workspaceId);
  const { wanted, installed, setDraft: setPickedDraft, update } = useDefaultAgent(undefined, envId);
  // A machine without the picked CLI runs one it has, and says so.
  const choice = pickProvider(wanted, installed);
  const setPicked = useCallback(
    (next: AgentChoice) => {
      if (!rememberPick) return setPickedDraft(next);
      update(next);
      setPickedDraft(null);
    },
    [rememberPick, setPickedDraft, update],
  );
  const draftKey = startDraftKey(workspaceId);
  // What is attached stays on this Mac until the message goes: another machine can be picked till then.
  const { text: draft, files, picked, setText: setDraft, setFiles, pick } = useDraft(draftKey, LOCAL);
  const field = useRef<PromptHandle>(null);
  // The same menus as a session's composer: `@` reads the folder and names the workspace's others, `/` offers what exists before a session does.
  const projectFiles = useProjectFiles(indexFiles ? cwd : null, envId);
  const resolvePath = useCallback(
    (path: string) => {
      if (!cwd) return null;
      if (path.startsWith("/")) return path;
      const rest = path.replace(/^\.\//, "").replace(/\/+$/, "");
      return rest && rest !== "." ? `${cwd.replace(/\/+$/, "")}/${rest}` : cwd;
    },
    [cwd],
  );
  // Home is no repo: only a project has worktrees to name.
  const trees = useRepoTrees(indexFiles ? (cwd ?? "") : "", envId);
  const worktrees = useMemo(() => treeMentions(trees), [trees]);
  useEffect(() => field.current?.focus(), []);

  const addPaths = (paths: string[]) => {
    setFiles((prev) => {
      const seen = new Set(prev.map((file) => file.path));
      return [...prev, ...paths.filter((item) => !seen.has(item) && seen.add(item)).map(attachedFrom)];
    });
    field.current?.focus();
  };
  const machines = useStartMachines(workspaceId, envId);
  const setup = useMachineSetup(workspaceId);
  const send = useStartSend({
    draftKey,
    machines,
    setup,
    envId,
    onUploaded: addPaths,
    message: () => ({
      text: draft.trim(),
      files,
      // The agents and worktrees it names go as links to their ids and paths, as a session's composer sends them.
      linked: linkMentions(draft.trim(), mentionedAgents(draft.trim(), agents), mentionedTrees(draft.trim(), worktrees, agents)),
    }),
    post: (linked, sent, on) => onAsk(linked, choice, sent, on),
    // A pick made here was for this session: the next first screen opens on the preferred agent again.
    onSent: () => {
      if (!rememberPick) setPickedDraft(null);
    },
  });
  const attach = async () => addPaths(await pickFiles());
  const pasted = (list: File[]) => {
    send.startUploads(fileJobs(list, LOCAL));
  };
  const canSend = draft.trim().length > 0 || files.length > 0 || send.uploading;
  const pickMachine = (next: string) => {
    send.cancel();
    if (onPickMachine) onPickMachine(next);
    else pickStart(workspaceId, next);
    // Its row said so: picked there, the workspace is put on it now.
    if (machines.machines.find((machine) => machine.envId === next)?.state === "setup") setup.run(next);
    field.current?.focus();
  };
  const swapped = envId !== LOCAL && choice.provider !== wanted.provider;

  const fitted = fitChoice(choice);
  const canFast = fastChoice(fitted.provider, fitted.model).available;
  const hasEfforts = effortsOf(fitted.provider, fitted.model).length > 0;
  const actions = startActions(canFast, hasEfforts);

  // The same three bands as a session's first screen (head, composer, ways in), so the two line up.
  return (
    <div data-workspace-start className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-[4] flex-col items-center justify-end overflow-hidden">
        <EmptyHead
          mark={<CrewGlyph className="size-14" />}
          title={title}
          facts={
            <>
              {facts}
              {machines.machines.length > 1 && machines.current && (
                <MachineFact machines={machines.machines} current={machines.current} onPick={pickMachine} />
              )}
            </>
          }
        />
      </div>
      <StartStatus
        machines={machines}
        setup={setup}
        sending={send.sending}
        problem={send.problem}
        swapped={swapped ? { from: providerOf(wanted.provider)?.label ?? wanted.provider, to: providerOf(choice.provider)?.label ?? choice.provider } : null}
        onOpenTerminal={onOpenTerminal}
      />
      {off ? (
        <OffRow link={off} />
      ) : machines.current?.state === "setup" && setup.busy !== envId ? (
        <NotHereRow workspaceId={workspaceId} envId={envId} name={machines.current.name} />
      ) : (
        <div className="ds-composer-wrap relative mx-auto w-full max-w-chat shrink-0 px-6 py-1">
          <SetupClip workspaceId={workspaceId} roomy />
          <PromptWell
            ref={field}
            envId={envId}
            filesEnv={LOCAL}
            draft={draft}
            onDraft={setDraft}
            files={files}
            picked={picked}
            onPickPath={pick}
            uploads={send.uploads}
            onRemoveFile={(item) => setFiles((prev) => prev.filter((file) => file.path !== item))}
            onDismissUpload={send.dismissUpload}
            onAttach={() => void attach()}
            onPasteFiles={pasted}
            projectFiles={projectFiles}
            resolvePath={resolvePath}
            agents={agents}
            worktrees={worktrees}
            commands={actions}
            choice={choice}
            onChoice={setPicked}
            placeholder="Ask anything…"
            label="Ask anything"
            roomy
            canSend={canSend}
            onSend={send.send}
            trailing={
              <SendButton
                stopping={false}
                pending={send.armed}
                onCancel={send.cancel}
                canSend={canSend}
                label="Send"
                title={send.armed ? (send.uploading ? "Sending once the files upload. Click to cancel." : "Sending once the machine is ready. Click to cancel.") : "Send (↵)"}
                stopTitle=""
                onStop={() => undefined}
              />
            }
          />
          <div className="ds-status" />
        </div>
      )}
      <div className="min-h-0 flex-[6] overflow-y-auto">
        <IntroWaysFrame>{ways}</IntroWaysFrame>
      </div>
    </div>
  );
}

export function WorkspaceStart({
  workspaceId,
  places,
  defaultPath,
  onPlace,
  onCreateWorktree,
  branching,
  agents,
  onPickMachine,
  onOpenTerminal,
  onAsk,
}: {
  workspaceId: string;
  /** The worktrees a session can start in, and the one on screen in the sidebar. */
  places: Place[];
  /** Null while the workspace has no folder on this machine: its first session makes it. */
  defaultPath: string | null;
  /** A worktree picked on the badge, remembered: the next first screen opens on it too. */
  onPlace: (path: string) => void;
  /** A worktree made on a new branch from the badge's search, then picked; absent when none can be made. */
  onCreateWorktree?: ((branch: string) => Promise<void>) | undefined;
  /** Why no branch can be made here (`branchBase`), or null. */
  branching?: string | null;
  /** The workspace's bots and sessions, for `@`. */
  agents: readonly Session[];
  onPickMachine: (envId: string) => void;
  onOpenTerminal: (envId: string) => void;
  /** A new session on `envId`, in the worktree at `path`, with `text` as its first message, in what the chips say. */
  onAsk: (text: string, choice: AgentChoice, path: string | null, files: AttachedFile[], envId: string) => Asked;
}) {
  const off = useOffStart(workspaceId);
  const place = places.find((item) => item.path === defaultPath);
  return (
    <StartScreen
      workspaceId={workspaceId}
      title="What are we working on?"
      cwd={defaultPath}
      facts={place && <WorktreeFact place={place} places={places} onMove={onPlace} onCreate={onCreateWorktree} blocked={branching} />}
      agents={agents}
      off={off}
      onPickMachine={onPickMachine}
      onOpenTerminal={onOpenTerminal}
      onAsk={(text, choice, files, envId) => onAsk(text, choice, defaultPath, files, envId)}
    />
  );
}

