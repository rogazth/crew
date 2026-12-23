// A workspace's dialog: its face and name atop a sidebar of its sections (SectionDialog.tsx), edited there so they
// show once and on every section; General (its description, its repositories and the way to remove it), Connectors
// (the app's accounts it uses) and Rules (what everyone in it follows, each rule saved by its own Save). Each change
// is written as it is made, so a close asks only while a rule is open with words not saved. One being made has a
// dialog of its own (NewWorkspace.tsx); what was refused once it existed opens it here, said on its section.
import { BookTextIcon, InfoIcon, PlugIcon, SlidersHorizontalIcon } from "lucide-react";
import { useEffect, useRef, useState, type Dispatch, type KeyboardEvent, type ReactNode, type SetStateAction } from "react";
import { CrewGlyph } from "../chrome/CrewGlyph";
import { Button, Tooltip } from "../chrome/kit";
import { SectionDialog, type DialogSection, type LeaveReason } from "../chrome/SectionDialog";
import { DangerAction } from "../chrome/SettingsSection";
import { WorkspaceIconButton, WorkspaceIconProblem } from "../chrome/WorkspaceIcon";
import { WorkspaceDescription } from "../chrome/WorkspaceProfileSections";
import { useEnvOf } from "../hooks/useEnvLinks";
import { useReposAcross } from "../hooks/useRepoMachines";
import { useRules } from "../hooks/useRules";
import { useSettingsDialog } from "../hooks/useSettingsDialog";
import { LOCAL } from "../lib/client/registry";
import { stateOf } from "../lib/newWorkspace";
import type { Workspace } from "../lib/types";
import { troubledIn } from "../lib/workspaceRepos";
import { NO_RULE_DRAFTS, pendingRules, type RuleDrafts, type SectionKey } from "../lib/workspaceDialog";
import { WorkspaceConnectors } from "./settings/integrations/WorkspaceConnectors";
import { AgentChanges } from "./AgentChanges";
import { JoinByHand, JoinSuggestions } from "./JoinWorkspaces";
import { NewWorkspace, type Frame } from "./NewWorkspace";
import { WorkspaceMachines } from "./WorkspaceMachines";
import { WorkspaceRepos } from "./WorkspaceRepos";
import { RulesEditor } from "./WorkspaceRulesEditor";

/**
 * What the dialog has open: a workspace being made, or one that exists, on a section, maybe with what wasn't saved.
 * `envId` is a machine that shares no list with this Mac: the new one is only there.
 */
export type WorkspaceDialogOpen =
  | { mode: "create"; envId?: string }
  | { mode: "edit"; workspace: Workspace; section?: SectionKey; leftovers?: Leftover[] };

/** Something written after the workspace was made that was refused: where it shows, and what to say. */
export type Leftover = {
  section: SectionKey;
  /** What happened, plainly, over the section. */
  text: string;
  /** The same in a few words, for the dot by the section's name. */
  short: string;
  /** What crewd said, in a tooltip. */
  detail?: string;
};

const SECTIONS: DialogSection<SectionKey>[] = [
  { key: "general", label: "General", icon: SlidersHorizontalIcon },
  { key: "connectors", label: "Connectors", icon: PlugIcon },
  { key: "rules", label: "Rules", icon: BookTextIcon },
];

const PAGES: Record<SectionKey, { title: string; subtitle?: string }> = {
  general: { title: "General" },
  connectors: { title: "Connectors", subtitle: "The accounts its bots and sessions can use." },
  rules: { title: "Rules", subtitle: "Every bot and session here follows them." },
};

/** The name atop the sidebar: a line of its own, hovered and focused like a field. */
/** The name's type, the same on the field and on the two lines that stand for it at rest. */
const NAME_TYPE = "px-2 py-1 text-[15px] leading-5 font-semibold tracking-[-0.01em] break-words";

/** Its image, refused once it was made. */
const IMAGE_REFUSED: Leftover = {
  section: "general",
  text: "Crew couldn’t save its image. Pick it again above.",
  short: "Its image wasn’t saved",
};


/** The host: what is open, held through the dialog's way out. */
export function WorkspaceDialog({
  open: target,
  workspaces,
  onCreated,
  onClose,
  onRename,
  onRemove,
  onManageConnectors,
  onOpenTerminal,
}: {
  open: WorkspaceDialogOpen | null;
  /** Every workspace: the live row of the one open, and what "every one but this" lists for an account. */
  workspaces: Workspace[];
  /** Made; `leftovers`, what was written after it and refused. */
  onCreated: (workspace: Workspace, leftovers: Leftover[]) => void;
  onClose: () => void;
  onRename: (workspace: Workspace, name: string) => void;
  onRemove: (workspace: Workspace) => void;
  /** Closes it for a terminal in the workspace on a machine. */
  onOpenTerminal: (workspace: Workspace, envId: string) => void;
  /** Closes it for Settings › Connectors. */
  onManageConnectors: () => void;
}) {
  const { shown, leaving, backdrop, panel } = useSettingsDialog(target);
  const frame = { leaving, backdrop, panel };
  if (!shown) return null;
  if (shown.mode === "create")
    return (
      <NewWorkspace
        key={shown.envId ?? LOCAL}
        frame={frame}
        envId={shown.envId ?? LOCAL}
        onCreated={(workspace, problem) => onCreated(workspace, problem === null ? [] : [{ ...IMAGE_REFUSED, detail: problem }])}
        onClose={onClose}
      />
    );
  const live = workspaces.find((w) => w.id === shown.workspace.id);
  return (
    <EditWorkspace
      key={shown.workspace.id}
      frame={frame}
      workspace={live ?? shown.workspace}
      gone={!live && !leaving}
      workspaces={workspaces}
      start={shown.section ?? "general"}
      leftovers={shown.leftovers ?? []}
      onClose={onClose}
      onRename={(name) => onRename(shown.workspace, name)}
      onRemove={() => onRemove(live ?? shown.workspace)}
      onManageConnectors={onManageConnectors}
      onOpenTerminal={onOpenTerminal}
    />
  );
}

/* ── A workspace that exists ────────────────────────────────────────── */

function EditWorkspace({
  frame,
  workspace,
  gone,
  workspaces,
  start,
  leftovers: given,
  onClose,
  onRename,
  onRemove,
  onManageConnectors,
  onOpenTerminal,
}: {
  frame: Frame;
  workspace: Workspace;
  /** Removed while open: it closes. */
  gone: boolean;
  workspaces: Workspace[];
  start: SectionKey;
  leftovers: Leftover[];
  onClose: () => void;
  onRename: (name: string) => void;
  onRemove: () => void;
  onManageConnectors: () => void;
  onOpenTerminal: (workspace: Workspace, envId: string) => void;
}) {
  const [section, setSection] = useState<SectionKey>(start);
  // What wasn't saved when it was made: each on its section until it is let go.
  const [leftovers, setLeftovers] = useState<Leftover[]>(given);
  const drop = (one: Leftover) => setLeftovers((prev) => prev.filter((other) => other !== one));
  // Rules open in Rules: what is typed in them, kept while another section shows, and how many would be lost.
  const [ruleDrafts, setRuleDrafts] = useState<RuleDrafts>(NO_RULE_DRAFTS);
  const [pending, setPending] = useState(0);
  // Closing would lose what was typed and not saved: the footer asks first.
  const [confirming, setConfirming] = useState(false);
  const unsaved = pending === 0 ? null : pending === 1 ? "A rule you’re writing isn’t saved." : `${pending} rules you’re writing aren’t saved.`;
  const leave = (reason: LeaveReason) => {
    // Asked already: Escape takes the question back, a press elsewhere leaves it standing. Only Discard discards.
    if (confirming) {
      if (reason === "escape") setConfirming(false);
      return;
    }
    if (unsaved) setConfirming(true);
    else onClose();
  };
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  const home = Boolean(workspace.home);
  const here = useEnvOf(workspace.id) === LOCAL;
  const across = useReposAcross(workspace.id);
  const troubled =
    across.machines.length > 1 ? troubledIn(across) : (workspace.repos ?? []).filter((repo) => stateOf(repo).tone === "problem").length;
  const repoTrouble = troubled === 0 ? undefined : troubled === 1 ? "A repository needs attention" : `${troubled} repositories need attention`;
  const alertOf = (key: SectionKey) =>
    [...leftovers.filter((one) => one.section === key).map((one) => one.short), ...(key === "general" && repoTrouble ? [repoTrouble] : [])].join(
      ". ",
    ) || undefined;

  return (
    <SectionDialog
      label="Workspace settings"
      head={
        home ? (
          // Home is the window's own: its face and name stay, and it cannot be removed.
          <Identity
            face={
              <span aria-hidden className="grid size-12 place-items-center rounded-[15px] bg-card ring-1 ring-border">
                <CrewGlyph className="size-9" />
              </span>
            }
            name={<span className="block h-8 truncate text-[15px] leading-8 font-semibold tracking-[-0.01em]">Home</span>}
          />
        ) : (
          <Identity
            face={<WorkspaceIconButton workspace={workspace} />}
            name={<NameField value={workspace.name} onKeep={onRename} />}
            problem={<WorkspaceIconProblem workspace={workspace} />}
          />
        )
      }
      sections={SECTIONS.map((item) => ({ ...item, alert: alertOf(item.key) }))}
      section={section}
      onSection={setSection}
      title={PAGES[section].title}
      subtitle={PAGES[section].subtitle}
      leaving={frame.leaving}
      backdropRef={frame.backdrop}
      panelRef={frame.panel}
      onLeave={leave}
      footer={
        confirming && unsaved ? (
          <DiscardQuestion question="Close anyway?" note={unsaved} onKeep={() => setConfirming(false)} onDiscard={onClose} />
        ) : undefined
      }
    >
      {leftovers
        .filter((one) => one.section === section)
        .map((one) => (
          <LeftoverNotice key={one.short} leftover={one} onDrop={() => drop(one)} />
        ))}
      {section === "general" && (
        <>
          <JoinSuggestions workspaces={workspaces} of={workspace} />
          <WorkspaceDescription workspace={workspace} />
          {!home && <WorkspaceMachines workspace={workspace} />}
          <WorkspaceRepos workspace={workspace} local={here} onOpenTerminal={(envId) => onOpenTerminal(workspace, envId)} />
          <AgentChanges workspaceId={workspace.id} />
          {!home && (
            <DangerAction onClick={onRemove} start={<JoinByHand workspace={workspace} workspaces={workspaces} />}>
              Remove workspace
            </DangerAction>
          )}
        </>
      )}
      {section === "connectors" && <WorkspaceConnectors workspace={workspace} workspaces={workspaces} onManage={onManageConnectors} />}
      {section === "rules" && <StoredRules workspace={workspace} drafts={ruleDrafts} onDrafts={setRuleDrafts} onPending={setPending} />}
    </SectionDialog>
  );
}

/** The rules of a workspace that exists, as stored; says how many open ones would be lost. */
function StoredRules({
  workspace,
  drafts,
  onDrafts,
  onPending,
}: {
  workspace: Workspace;
  drafts: RuleDrafts;
  onDrafts: Dispatch<SetStateAction<RuleDrafts>>;
  onPending: (count: number) => void;
}) {
  const rules = useRules({ kind: "workspace", id: workspace.id });
  const pending = pendingRules(drafts, rules.rows);
  useEffect(() => onPending(pending), [pending, onPending]);
  return <RulesEditor rules={rules} drafts={drafts} onDrafts={onDrafts} />;
}

/** The sidebar's head: the face over the name, both edited there. */
function Identity({ face, name, problem }: { face: ReactNode; name: ReactNode; problem?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-2.5">
      {face}
      <div className="w-full min-w-0">
        {name}
        {problem}
      </div>
    </div>
  );
}

/** A workspace's name, renamed when Enter or leaving the field keeps it; Escape takes it back. */
function NameField({ value, onKeep }: { value: string; onKeep: (name: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const back = useRef(false);
  return (
    <NameBox
      value={text ?? value}
      onFocus={() => setText(value)}
      onChange={setText}
      onBlur={() => {
        const next = (text ?? value).trim();
        const keep = !back.current;
        back.current = false;
        setText(null);
        if (keep && next && next !== value) onKeep(next);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
        event.preventDefault();
        event.stopPropagation();
        back.current = event.key === "Escape";
        event.currentTarget.blur();
      }}
    />
  );
}

/**
 * The name in the sidebar's head, edited right there. At rest it takes two lines at most, the rest in its tooltip;
 * under the pointer and in focus it shows a field's edge, and in focus all of it. One line of text: Enter is the
 * form's, and a pasted line break becomes a space.
 */
function NameBox({
  value,
  onChange,
  onKeyDown,
  onFocus,
  onBlur,
}: {
  value: string;
  onChange: (text: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onFocus: () => void;
  onBlur: () => void;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="relative -mx-2 w-[calc(100%+16px)] min-w-0" title={editing ? undefined : value.trim() || undefined}>
      <textarea
        aria-label="Name"
        rows={1}
        value={value}
        maxLength={80}
        spellCheck={false}
        onFocus={() => {
          setEditing(true);
          onFocus();
        }}
        onBlur={() => {
          setEditing(false);
          onBlur();
        }}
        onChange={(event) => onChange(event.target.value.replace(/\s*[\r\n]+\s*/g, " "))}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
          onKeyDown(event);
        }}
        className={`block w-full min-w-0 cursor-text resize-none rounded-md bg-transparent ${NAME_TYPE} ring-1 ring-transparent outline-none [field-sizing:content] transition-[box-shadow,background-color] hover:ring-border-strong focus:bg-surface focus:ring-border-strong ${
          editing ? "max-h-[88px] overflow-y-auto" : "max-h-[48px] overflow-hidden text-transparent"
        }`}
      />
      {/* At rest the field's own text hides, and these two lines stand in for it, with "…" where it is cut. */}
      {!editing && value && (
        // The padding sits outside the clamp, or the third line's top shows through it.
        <span aria-hidden className={`pointer-events-none absolute inset-x-0 top-0 ${NAME_TYPE}`}>
          <span className="line-clamp-2">{value}</span>
        </span>
      )}
    </div>
  );
}

/** What wasn't saved when it was made, over the section it is about: what happened in plain words, crewd's in a tooltip. */
function LeftoverNotice({ leftover: { section, text, detail }, onDrop }: { leftover: Leftover; onDrop: () => void }) {
  return (
    <div role="alert" data-leftover={section} className="mb-5 rounded-xl bg-danger/8 px-4 py-3">
      <p className="flex items-start gap-1.5 text-[12.5px] leading-[18px] text-danger">
        <span className="min-w-0 flex-1">{text}</span>
        {detail && (
          <Tooltip
            content={detail}
            render={<span tabIndex={0} className="-m-1 flex shrink-0 rounded p-1 outline-none focus-visible:ring-2 focus-visible:ring-focus/50" />}
          >
            <InfoIcon className="size-3.5" />
            <span className="sr-only">What Crew was told: {detail}</span>
          </Tooltip>
        )}
      </p>
      <div className="mt-2.5 flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onDrop}>
          Dismiss
        </Button>
      </div>
    </div>
  );
}

/**
 * The footer's question when a close would lose what was typed: the focus on staying, so a second Enter or Escape
 * keeps it. Answered with Keep editing or Escape, the focus goes back where it was, else to the dialog, so Escape
 * still reaches it.
 */
function DiscardQuestion({ question, note, onKeep, onDiscard }: { question: string; note: string; onKeep: () => void; onDiscard: () => void }) {
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = keep.current?.closest<HTMLElement>('[role="dialog"]') ?? null;
    keep.current?.focus();
    return () => {
      // Only when the focus went with the question: a press elsewhere put it where it belongs.
      const lost = document.activeElement === null || document.activeElement === document.body;
      if (!lost) return;
      const back = before?.isConnected && dialog?.contains(before) ? before : dialog;
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div role="alertdialog" aria-label={question} className="flex min-w-0 flex-1 items-center justify-end gap-2">
      <span className="mr-auto min-w-0 text-[13px]">
        <span className="font-medium">{question}</span> <span className="text-text-muted">{note}</span>
      </span>
      <Button ref={keep} variant="ghost" onClick={onKeep}>
        Keep editing
      </Button>
      <Button variant="danger" onClick={onDiscard}>
        Discard
      </Button>
    </div>
  );
}
