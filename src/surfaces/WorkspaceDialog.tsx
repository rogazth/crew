// A workspace's dialog, for one being made and for one that exists: its face and name atop a sidebar of its sections
// (SectionDialog.tsx), edited there so they show once and on every section; General (its description and
// repositories, and for one that exists the way to remove it), Connectors (the app's accounts it uses) and Rules (what
// everyone in it follows, each rule saved by its own Save).
// Made: everything is a draft until Create, which any section offers once it has a name; what goes after the
// workspace exists (its image, description, rules and accounts) is written then, each on its own, and what is
// refused opens it here, said on its section with a dot by its name, with what was typed kept to try again. A close
// that would lose a draft asks first, in the footer. Existing: each change is written as it is made, so a close
// asks only while what was typed at its making waits there unsaved, or a rule is open with words not saved. Going to
// Settings › Connectors from one being made parks it, and the next "New workspace" opens it as it was.
import { BookTextIcon, FolderIcon, GitBranchIcon, InfoIcon, PlugIcon, PlusIcon, SlidersHorizontalIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type Dispatch, type KeyboardEvent, type ReactNode, type Ref, type SetStateAction } from "react";
import { CrewGlyph } from "../chrome/CrewGlyph";
import { TailFirst } from "../chrome/FolderPath";
import { Button, IconButton, Tooltip } from "../chrome/kit";
import { SectionDialog, type DialogSection, type LeaveReason } from "../chrome/SectionDialog";
import { EditableFace, InstructionsField } from "../chrome/SettingsDialog";
import { DangerAction, Section } from "../chrome/SettingsSection";
import { FaceMenu, WorkspaceIconButton, WorkspaceIconProblem } from "../chrome/WorkspaceIcon";
import { WorkspaceDescription } from "../chrome/WorkspaceProfileSections";
import { useEnvOf } from "../hooks/useEnvLinks";
import { useRules } from "../hooks/useRules";
import { useSettingsDialog } from "../hooks/useSettingsDialog";
import * as api from "../lib/api";
import { LOCAL, centralOf, heardOf, linkOf } from "../lib/client/registry";
import { open } from "../lib/host";
import { addDraft, draftDetail, nameProblem, savedAs, stateOf, type Draft } from "../lib/newWorkspace";
import type { RepoSource, WorkspacePreview } from "../lib/protocol";
import { tidyRule, type RuleRow } from "../lib/rules";
import type { Workspace } from "../lib/types";
import { bindingsFor, holdsDraft, NO_RULE_DRAFTS, pendingRules, rulesToAdd, type RuleDrafts, type SectionKey } from "../lib/workspaceDialog";
import { problemOf, readUpload, upload, UPLOAD_TYPES } from "../lib/workspaceIcons";
import { workspaceMark } from "../lib/workspaces";
import { reload as reloadConnectors, useIntegrations } from "./settings/integrations/store";
import { WorkspaceConnectors } from "./settings/integrations/WorkspaceConnectors";
import { AgentChanges } from "./AgentChanges";
import { JoinByHand, JoinSuggestions } from "./JoinWorkspaces";
import { WorkspaceMachines } from "./WorkspaceMachines";
import { DetailLine, WorkspaceRepos } from "./WorkspaceRepos";
import { RulesEditor } from "./WorkspaceRulesEditor";
import { AddRepository, type AddFailure } from "./AddRepository";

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
  /** What was typed and isn't saved, shown under the text until it is. */
  kept?: { rules: string[] } | { description: string };
  /** Writes `kept` again. */
  retry?: () => Promise<unknown>;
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

const DESCRIPTION = "What this workspace is about, in a few lines.";

/** The name atop the sidebar: a line of its own, hovered and focused like a field. */
/** The name's type, the same on the field and on the two lines that stand for it at rest. */
const NAME_TYPE = "px-2 py-1 text-[15px] leading-5 font-semibold tracking-[-0.01em] break-words";

type Frame = {
  leaving: boolean;
  backdrop: ReturnType<typeof useSettingsDialog>["backdrop"];
  panel: ReturnType<typeof useSettingsDialog>["panel"];
};

const plain = (failure: unknown) => String(failure instanceof Error ? failure.message : failure).replace(/^Error:\s*/, "");

/** The host: what is open, held through the dialog's way out. */
export function WorkspaceDialog({
  open: target,
  workspaces,
  onCreated,
  onClose,
  onRename,
  onRemove,
  onManageConnectors,
}: {
  open: WorkspaceDialogOpen | null;
  /** Every workspace: the live row of the one open, and what "every one but this" lists for an account. */
  workspaces: Workspace[];
  /** Made; `leftovers`, what was written after it and refused. */
  onCreated: (workspace: Workspace, leftovers: Leftover[]) => void;
  onClose: () => void;
  onRename: (workspace: Workspace, name: string) => void;
  onRemove: (workspace: Workspace) => void;
  /** Closes it for Settings › Connectors; one being made is parked first, to open as it was next time. */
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
        workspaces={workspaces}
        onCreated={onCreated}
        onClose={onClose}
        onManageConnectors={onManageConnectors}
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
}) {
  const [section, setSection] = useState<SectionKey>(start);
  // What wasn't saved when it was made: each on its section until it is saved or let go.
  const [leftovers, setLeftovers] = useState<Leftover[]>(given);
  // Bumped when one is saved again, so the section reads what is stored now.
  const [fresh, setFresh] = useState(0);
  const drop = (one: Leftover) => setLeftovers((prev) => prev.filter((other) => other !== one));
  // Rules open in Rules: what is typed in them, kept while another section shows, and how many would be lost.
  const [ruleDrafts, setRuleDrafts] = useState<RuleDrafts>(NO_RULE_DRAFTS);
  const [pending, setPending] = useState(0);
  // Closing would lose what was typed and not saved: the footer asks first.
  const [confirming, setConfirming] = useState(false);
  const unsaved = unsavedLine(leftovers, pending);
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
  const troubled = (workspace.repos ?? []).filter((repo) => stateOf(repo).tone === "problem").length;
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
          <LeftoverNotice
            key={one.short}
            leftover={one}
            onSaved={() => {
              drop(one);
              setFresh((n) => n + 1);
            }}
            onDrop={() => drop(one)}
          />
        ))}
      {section === "general" && (
        <>
          <JoinSuggestions workspaces={workspaces} of={workspace} />
          <WorkspaceDescription
            key={fresh}
            workspace={workspace}
            // Written here since: the new one wins over the one that waited.
            onSaved={() => setLeftovers((prev) => prev.filter((one) => !(one.kept && "description" in one.kept)))}
          />
          <WorkspaceRepos workspace={workspace} local={here} />
          <WorkspaceMachines workspaceId={workspace.id} />
          <AgentChanges workspaceId={workspace.id} />
          {!home && (
            <DangerAction onClick={onRemove} start={<JoinByHand workspace={workspace} workspaces={workspaces} />}>
              Remove workspace
            </DangerAction>
          )}
        </>
      )}
      {section === "connectors" && <WorkspaceConnectors mode={{ kind: "edit", workspace }} workspaces={workspaces} onManage={onManageConnectors} />}
      {section === "rules" && <StoredRules key={fresh} workspace={workspace} drafts={ruleDrafts} onDrafts={setRuleDrafts} onPending={setPending} />}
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

/** What closing would lose, in a line: what was typed at its making and isn't saved, and rules open with words in them; null when nothing. */
function unsavedLine(leftovers: Leftover[], pending: number): string | null {
  const rules = leftovers.some((one) => one.kept && "rules" in one.kept);
  const description = leftovers.some((one) => one.kept && "description" in one.kept);
  const made =
    rules && description
      ? "Your rules and description weren’t saved."
      : rules
        ? "Your rules weren’t saved."
        : description
          ? "Your description wasn’t saved."
          : null;
  const open = pending === 0 ? null : pending === 1 ? "A rule you’re writing isn’t saved." : `${pending} rules you’re writing aren’t saved.`;
  return [made, open].filter(Boolean).join(" ") || null;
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
  ref,
  placeholder,
  autoFocus,
  invalid,
}: {
  value: string;
  onChange: (text: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  ref?: Ref<HTMLTextAreaElement>;
  placeholder?: string;
  autoFocus?: boolean;
  invalid?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="relative -mx-2 w-[calc(100%+16px)] min-w-0" title={editing ? undefined : value.trim() || undefined}>
      <textarea
        ref={ref}
        aria-label="Name"
        rows={1}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        maxLength={80}
        spellCheck={false}
        aria-invalid={invalid || undefined}
        onFocus={() => {
          setEditing(true);
          onFocus?.();
        }}
        onBlur={() => {
          setEditing(false);
          onBlur?.();
        }}
        onChange={(event) => onChange(event.target.value.replace(/\s*[\r\n]+\s*/g, " "))}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
          onKeyDown(event);
        }}
        className={`block w-full min-w-0 cursor-text resize-none rounded-md bg-transparent ${NAME_TYPE} ring-1 ring-transparent outline-none [field-sizing:content] transition-[box-shadow,background-color] placeholder:font-medium placeholder:text-placeholder hover:ring-border-strong focus:bg-surface focus:ring-border-strong aria-invalid:ring-[1.5px] aria-invalid:ring-danger/60 ${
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

/**
 * What wasn't saved when it was made, over the section it is about: what happened in plain words, crewd's in a
 * tooltip, what was typed under it, and the way to try again or let it go.
 */
function LeftoverNotice({ leftover, onSaved, onDrop }: { leftover: Leftover; onSaved: () => void; onDrop: () => void }) {
  const [saving, setSaving] = useState(false);
  const [detail, setDetail] = useState(leftover.detail);
  const { kept, retry } = leftover;
  const again = async () => {
    if (!retry) return;
    setSaving(true);
    try {
      await retry();
      onSaved();
    } catch (error) {
      setDetail(plain(error));
      setSaving(false);
    }
  };
  return (
    <div role="alert" data-leftover={leftover.section} className="mb-5 rounded-xl bg-danger/8 px-4 py-3">
      <p className="flex items-start gap-1.5 text-[12.5px] leading-[18px] text-danger">
        <span className="min-w-0 flex-1">{leftover.text}</span>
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
      {kept && "rules" in kept && (
        <ul aria-label="Rules not saved" className="mt-2.5 rounded-lg bg-surface px-3 [&>*+*]:border-t [&>*+*]:border-hairline">
          {kept.rules.map((rule, i) => (
            <li key={i} className="py-2 text-[13px] leading-[18px]">
              {rule}
            </li>
          ))}
        </ul>
      )}
      {kept && "description" in kept && (
        <p aria-label="Description not saved" className="mt-2.5 rounded-lg bg-surface px-3 py-2 text-[13px] leading-5 whitespace-pre-wrap">
          {kept.description}
        </p>
      )}
      <div className="mt-2.5 flex justify-end gap-2">
        <Button size="sm" variant="ghost" disabled={saving} onClick={onDrop}>
          {kept ? "Discard" : "Dismiss"}
        </Button>
        {retry && (
          <Button size="sm" variant="primary" loading={saving} onClick={() => void again()}>
            Try again
          </Button>
        )}
      </div>
    </div>
  );
}

/* ── A workspace being made ─────────────────────────────────────────── */

/** Whether this key is an Enter, spent here so nothing behind the dialog hears it. */
function pressedEnter(event: KeyboardEvent<HTMLElement>): boolean {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return false;
  event.preventDefault();
  event.stopPropagation();
  event.nativeEvent.stopImmediatePropagation();
  return true;
}

/** A workspace being made, set aside while Settings › Connectors is open, to come back as it was. */
type Parked = {
  /** The machine it was being made on: another one's "New workspace" starts empty. */
  envId: string;
  section: SectionKey;
  name: string;
  image: File | null;
  description: string;
  drafts: Draft[];
  rules: RuleRow[];
  ruleDrafts: RuleDrafts;
  chosen: Record<string, boolean>;
};

/** The one set aside, taken by the next "New workspace". Lives as long as the window: a reload forgets it. */
let parked: Parked | null = null;

function NewWorkspace({
  frame,
  envId,
  workspaces,
  onCreated,
  onClose,
  onManageConnectors,
}: {
  frame: Frame;
  /** This Mac, or a machine that shares no list with it. */
  envId: string;
  workspaces: Workspace[];
  onCreated: (workspace: Workspace, leftovers: Leftover[]) => void;
  onClose: () => void;
  onManageConnectors: () => void;
}) {
  // Taken once, at the first render: a draft left for Settings comes back where it was.
  const [back] = useState(() => {
    const taken = parked?.envId === envId ? parked : null;
    parked = null;
    return taken;
  });
  const [section, setSection] = useState<SectionKey>(back?.section ?? "general");
  const [name, setName] = useState(back?.name ?? "");
  const [touched, setTouched] = useState(false);
  const [image, setImage] = useState<{ file: File; url: string } | null>(() =>
    back?.image ? { file: back.image, url: URL.createObjectURL(back.image) } : null,
  );
  const [imageProblem, setImageProblem] = useState<string | null>(null);
  const [description, setDescription] = useState(back?.description ?? "");
  const [drafts, setDrafts] = useState<Draft[]>(back?.drafts ?? []);
  const [addProblem, setAddProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [rules, setRules] = useState<RuleRow[]>(back?.rules ?? []);
  const [ruleDrafts, setRuleDrafts] = useState<RuleDrafts>(back?.ruleDrafts ?? NO_RULE_DRAFTS);
  const [chosen, setChosen] = useState<Record<string, boolean>>(back?.chosen ?? {});
  // What crewd says the workspace and its repos will be saved as; "" root when it couldn't say.
  const [preview, setPreview] = useState<WorkspacePreview | null>(null);
  const [creating, setCreating] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // Create was pressed with rules still open: said in the footer until they're all closed.
  const [openRules, setOpenRules] = useState(false);
  // Closing would lose the draft: the footer asks first.
  const [confirming, setConfirming] = useState(false);
  const nameField = useRef<HTMLTextAreaElement>(null);
  const face = useRef<HTMLSpanElement>(null);
  const [faceMenu, setFaceMenu] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const connectors = useIntegrations();
  // Said under the name when it will only be on another machine.
  const machine = envId === LOCAL ? null : (linkOf(envId)?.name ?? null);

  useEffect(() => () => void (image && URL.revokeObjectURL(image.url)), [image]);

  // The folder it would get and each repo's name in it: crewd's own rule, so two repos called the same show as
  // they'll be saved. Asked a beat after the typing stops.
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .previewWorkspace(
          name.trim(),
          drafts.map((draft) => draft.source),
          envId,
        )
        .then(
          (answer) => !cancelled && setPreview(answer),
          () => !cancelled && setPreview({ root: "", names: [] }),
        );
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [name, drafts, envId]);

  const invalidName = nameProblem(name);
  const kept = rules.map((row) => tidyRule(row.text)).filter(Boolean);
  const pending = pendingRules(ruleDrafts, rules);
  // Once they're all closed the notice is done: a rule opened later doesn't bring it back.
  if (openRules && !pending) setOpenRules(false);
  const said =
    openRules && pending
      ? pending === 1
        ? "Save or cancel the rule you’re writing first."
        : "Save or cancel the rules you’re writing first."
      : failure;
  const drafted = holdsDraft({
    name,
    image: Boolean(image),
    repos: drafts.length,
    description,
    rules: kept.length + pending,
    switched: Object.keys(chosen).length,
  });

  /** Each checked and listed in order, so the same repository twice, in two spellings, is said; what wasn't listed comes back. */
  async function add(sources: RepoSource[]): Promise<AddFailure[]> {
    setAdding(true);
    setAddProblem(null);
    const failed: AddFailure[] = [];
    try {
      for (const source of sources) {
        try {
          const draft: Draft = { source, found: await api.inspectRepo(source, envId) };
          // Against the list as it is by now: one can be removed while another is checked.
          const next = addDraft(await latest(setDrafts), draft);
          if ("problem" in next) failed.push({ source, problem: next.problem });
          else setDrafts((prev) => [...prev, draft]);
        } catch (error) {
          failed.push({ source, problem: plain(error) });
        }
      }
      return failed;
    } finally {
      setAdding(false);
    }
  }

  async function importFolder() {
    const picked = await open({ directory: true, multiple: false });
    if (typeof picked !== "string") return;
    const [failed] = await add([{ path: picked }]);
    if (failed) setAddProblem(failed.problem);
  }

  async function pickImage(file: File | undefined) {
    if (!file) return;
    try {
      await readUpload(file);
      setImage({ file, url: URL.createObjectURL(file) });
      setImageProblem(null);
    } catch (error) {
      setImageProblem(plain(error));
    }
  }

  async function create() {
    if (creating || adding) return;
    setConfirming(false);
    if (invalidName) {
      setTouched(true);
      setSection("general");
      requestAnimationFrame(() => nameField.current?.focus());
      return;
    }
    // A rule still open is either kept or let go by the person: Create doesn't guess which.
    if (pending) {
      setSection("rules");
      setOpenRules(true);
      return;
    }
    setCreating(true);
    setFailure(null);
    let workspace: Workspace;
    try {
      workspace = await makeWorkspace(
        name.trim(),
        drafts.map((draft) => draft.source),
        envId,
      );
    } catch (error) {
      setFailure(plain(error));
      setCreating(false);
      return;
    }
    onCreated(workspace, await saveTheRest(workspace));
  }

  /**
   * What is the workspace's own, once there is one: each written on its own (the description and the rules too, so
   * one refused is never saved twice by a try again), and what was refused said with what was typed.
   */
  async function saveTheRest(workspace: Workspace): Promise<Leftover[]> {
    const leftovers: Leftover[] = [];
    if (image) {
      await upload(workspace.id, image.file);
      const problem = problemOf(workspace.id);
      if (problem)
        leftovers.push({
          section: "general",
          text: "Crew couldn’t save its image. Pick it again above.",
          short: "Its image wasn’t saved",
          detail: problem,
        });
    }
    const told = description.trim();
    if (told) {
      const retry = () => api.saveWorkspaceProfile(workspace.id, { description: told, add: [], edit: [], remove: [] });
      await retry().catch((error) =>
        leftovers.push({
          section: "general",
          text: "Crew couldn’t save your description. It’s below, try again.",
          short: "Your description wasn’t saved",
          detail: plain(error),
          kept: { description: told },
          retry,
        }),
      );
    }
    if (kept.length) {
      const rules = [...kept];
      // Again, only those not there by now: written meanwhile, or saved by a try that was told it failed.
      const retry = async () => {
        const add = rulesToAdd(
          rules,
          (await api.getWorkspaceProfile(workspace.id)).rules.map((rule) => rule.body),
        );
        if (add.length) await api.saveWorkspaceProfile(workspace.id, { add, edit: [], remove: [] });
      };
      const first = () => api.saveWorkspaceProfile(workspace.id, { add: rules, edit: [], remove: [] });
      const lostDescription = leftovers.some((one) => one.kept && "description" in one.kept);
      await first().catch((error) =>
        leftovers.push({
          section: "rules",
          text: `Crew couldn’t save your rules. They’re below, try again.${lostDescription ? " Your description wasn’t saved either: it’s waiting in General." : ""}`,
          short: "Your rules weren’t saved",
          detail: plain(error),
          kept: { rules },
          retry,
        }),
      );
    }
    // Each switch is its own try again: the account's row below writes it as it is flipped.
    const accounts = connectors.connectors.flatMap((connector) => connector.accounts);
    const bindings = bindingsFor(accounts, chosen, workspace.id, [...workspaces.map((w) => w.id), workspace.id]);
    const refused: string[] = [];
    for (const binding of bindings) await api.accountWorkspacesSet(binding.id, binding.workspaces).catch((error) => refused.push(plain(error)));
    if (bindings.length) void reloadConnectors();
    if (refused.length)
      leftovers.push({
        section: "connectors",
        text: `Crew couldn’t switch ${refused.length === 1 ? "one account" : `${refused.length} accounts`} as you chose. Switch ${refused.length === 1 ? "it" : "them"} again below.`,
        short: refused.length === 1 ? "An account wasn’t switched" : "Some accounts weren’t switched",
        detail: [...new Set(refused)].join("\n"),
      });
    // Rules lost first: what took the most typing, and their notice names the description too.
    return [...leftovers.filter((one) => one.section === "rules"), ...leftovers.filter((one) => one.section !== "rules")];
  }

  const leave = (reason: LeaveReason) => {
    if (creating) return;
    // Asked already: Escape takes the question back, a press elsewhere leaves it standing. Only Discard discards.
    if (confirming) {
      if (reason === "escape") setConfirming(false);
      return;
    }
    if (drafted) setConfirming(true);
    else onClose();
  };

  const draftRules = { rows: rules, error: null, commit: async (next: RuleRow[]) => setRules(next) };

  // Settings › Connectors takes the window: the draft waits, whole, for the next "New workspace".
  const manageConnectors = () => {
    parked = { envId, section, name, image: image?.file ?? null, description, drafts, rules, ruleDrafts, chosen };
    onManageConnectors();
  };

  const footer = confirming ? (
    <DiscardQuestion question="Discard this workspace?" note="Nothing has been made yet." onKeep={() => setConfirming(false)} onDiscard={onClose} />
  ) : (
    <>
      {said && (
        <span data-error className="mr-auto line-clamp-3 min-w-0 text-[12px] leading-4 text-danger" title={said}>
          {said}
        </span>
      )}
      <Button variant="ghost" disabled={creating} onClick={() => leave("close")}>
        Cancel
      </Button>
      <Button variant="primary" loading={creating} disabled={adding} onClick={() => void create()}>
        Create workspace
      </Button>
    </>
  );

  return (
    <SectionDialog
      label="New workspace"
      head={
        <Identity
          face={
            <span ref={face} className="relative">
              <EditableFace
                label={image ? "Change image" : "Choose image"}
                size="size-12 rounded-[15px]"
                {...(image ? { expanded: faceMenu } : {})}
                onClick={() => (image ? setFaceMenu(true) : picker.current?.click())}
              >
                <Mark name={name} image={image?.url ?? null} size="size-12 rounded-[15px] text-[15px]" />
              </EditableFace>
              <FaceMenu
                anchor={face}
                open={faceMenu}
                onOpenChange={setFaceMenu}
                onChange={() => picker.current?.click()}
                onRemove={() => setImage(null)}
              />
              <input
                ref={picker}
                type="file"
                accept={UPLOAD_TYPES}
                hidden
                onChange={(event) => {
                  void pickImage(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
            </span>
          }
          name={
            <NameBox
              ref={nameField}
              autoFocus
              value={name}
              placeholder="Name it"
              invalid={Boolean(touched && invalidName)}
              onChange={setName}
              onKeyDown={(event) => pressedEnter(event) && void create()}
            />
          }
          problem={
            (touched && invalidName) || imageProblem ? (
              <p data-error role="alert" className="mt-1 text-[12px] leading-4 text-danger">
                {touched && invalidName ? invalidName : imageProblem}
              </p>
            ) : machine ? (
              <p data-machine className="mt-1 truncate text-[12px] leading-4 text-text-muted">
                On {machine}
              </p>
            ) : null
          }
        />
      }
      sections={SECTIONS}
      section={section}
      onSection={setSection}
      title={PAGES[section].title}
      subtitle={PAGES[section].subtitle}
      leaving={frame.leaving}
      backdropRef={frame.backdrop}
      panelRef={frame.panel}
      onLeave={leave}
      footer={footer}
    >
      {section === "general" && (
        <>
          <Section title="Description">
            <InstructionsField draft label="Description" value={description} onKeep={setDescription} placeholder={DESCRIPTION} />
          </Section>
          <Section title="Repositories">
            <div className="flex flex-col items-start gap-3">
              {drafts.length === 0 ? (
                <p data-empty className="w-full rounded-xl bg-card px-4 py-3.5 text-[13px] text-text-muted">
                  No repositories here yet.
                </p>
              ) : (
                <ul aria-label="Repositories" className="w-full rounded-xl bg-card px-4 [&>*+*]:border-t [&>*+*]:border-hairline">
                  {drafts.map((draft, i) => (
                    <DraftRow
                      key={draft.source.url ?? draft.source.path}
                      draft={draft}
                      saved={savedAs(draft, preview?.names[i])}
                      onRemove={() => setDrafts((prev) => prev.filter((other) => other !== draft))}
                    />
                  ))}
                </ul>
              )}
              {addProblem && (
                <p data-error role="alert" className="px-1 text-[12px] leading-4 text-danger">
                  {addProblem}
                </p>
              )}
              <AddRepository
                envId={envId}
                have={drafts.map((draft) => draft.found.key ?? "")}
                onAdd={add}
                onImportFolder={envId === LOCAL ? () => void importFolder() : undefined}
              />
            </div>
          </Section>
        </>
      )}
      {section === "connectors" && (
        <WorkspaceConnectors mode={{ kind: "draft", chosen, onChoose: setChosen }} workspaces={workspaces} onManage={manageConnectors} />
      )}
      {section === "rules" && <RulesEditor rules={draftRules} drafts={ruleDrafts} onDrafts={setRuleDrafts} />}
    </SectionDialog>
  );
}

/**
 * With Central, a workspace goes to the list every machine shares and gets a folder where its first session runs.
 * Without it, or with Central off (whose refusal says so), this Mac makes it, folder and all.
 */
async function makeWorkspace(name: string, sources: RepoSource[], envId: string): Promise<Workspace> {
  const central = envId === LOCAL ? centralOf(LOCAL) : null;
  if (!central || linkOf(central)?.status !== "online") return api.createNewWorkspace(name, sources, envId);
  const made = await api.createCentralWorkspace(central, name, await api.centralSources(sources));
  await heardOf(made.id);
  return made;
}

/** The latest value of a list held in state, read through its setter without changing it. */
function latest<T>(set: (update: (prev: T) => T) => void): Promise<T> {
  return new Promise((resolve) =>
    set((prev) => {
      resolve(prev);
      return prev;
    }),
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

/** The tile the sidebar will draw: the chosen image, else the name's initials. */
function Mark({ name, image, size }: { name: string; image: string | null; size: string }) {
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center overflow-hidden bg-accent font-semibold tracking-wide text-inverse ${size}`}>
      {image ? (
        <img src={image} alt="" className="size-full bg-surface object-contain" />
      ) : name.trim() ? (
        workspaceMark(name)
      ) : (
        <PlusIcon className="size-[45%]" />
      )}
    </span>
  );
}

/** A repository picked, not added yet; `saved`, the name it will have in the workspace's folder. */
function DraftRow({ draft, saved, onRemove }: { draft: Draft; saved: { lead: string; name: string } | null; onRemove: () => void }) {
  const Glyph = draft.source.url ? GitBranchIcon : FolderIcon;
  return (
    <li className="flex min-h-14 items-center gap-3 py-2.5" data-draft={draft.found.name}>
      <Glyph className="size-4 shrink-0 text-icon" />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-medium" title={draft.found.name}>
          {draft.found.name}
        </span>
        <DetailLine {...draftDetail(draft)} />
        {saved && saved.name !== draft.found.name && (
          <span className="flex min-w-0 gap-1 text-[12px] text-text-muted" title={`${saved.lead} ${saved.name}`}>
            <span className="shrink-0">{saved.lead}</span>
            <TailFirst className="min-w-0 flex-1">{saved.name}</TailFirst>
          </span>
        )}
      </div>
      <IconButton icon={XIcon} label={`Remove ${draft.found.name}`} className="size-7" onClick={onRemove} />
    </li>
  );
}
