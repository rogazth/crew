// The well a message is written in, for a session's composer and for the
// start screens alike: the field, its `@` and `/` menus, the list keys, the
// attachments and the plus, model and access chips. What sits around it (the
// clip, the status line) and what sending does are the caller's.
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { AccessPicker, ModelControls } from "../../chrome/ComposerControls";
import type { Opener } from "../../chrome/ModelPicker";
import { activatePrompt, promptLetter, registerPrompt, type Prompt, type PromptPickers } from "../../chrome/promptKeys";
import { useAgentIcons } from "../../hooks/useAgentIcons";
import type { Upload } from "../../hooks/useUploads";
import { completeAgentMention, nameMentionAt, searchAgents, searchTrees, type TreeMention } from "../../lib/agentMentions";
import type { AttachedFile } from "../../lib/blocks";
import { continueList, indentList, onIndentedListLine, onListLine, removeListMarker } from "../../lib/composerFormat";
import { completeMention, mentionAt, rememberMention } from "../../lib/mentions";
import type { CommandEntry } from "../../lib/protocol";
import { searchTabs, type TabMention } from "../../lib/tabMentions";
import { siteHost, siteIconUrl } from "../../lib/siteIcons";
import { effortsOf, fitChoice, selectedEffort, toggledFast, type AgentChoice } from "../../lib/providers";
import { nextEffort } from "../../lib/sessionOptions";
import { completeSlash, opensMessage, removeSlash, slashAt, slashRows, type SlashRow } from "../../lib/slashCommands";
import type { ProjectFile, Session } from "../../lib/types";
import { AttachmentStrip } from "./Attachments";
import { ChatEnvContext } from "./context";
import { AttachMenu } from "./ComposerParts";
import { AgentPicker, MentionPicker, TabPicker, TreePicker } from "./MentionPicker";
import { mentionKind } from "./mentionTarget";
import { hasWorktreePicker, openWorktreePicker } from "./panePlace";
import { PromptEditor, type PromptHandle } from "./PromptEditor";
import { SlashPicker } from "./SlashPicker";
import { useMentionMenu } from "./useMentionMenu";
import { usePickerAnchor } from "./usePickerAnchor";

type Props = {
  ref?: Ref<PromptHandle>;
  draft: string;
  onDraft: (value: string) => void;
  files: AttachedFile[];
  /**
   * Paths picked from the `@` menu for this draft that the index does not hold, as its text names them:
   * a draft read back after a reload still draws their chips and sends them.
   */
  picked?: readonly string[] | undefined;
  /** One more of them was picked. */
  onPickPath?: ((path: string) => void) | undefined;
  uploads: Upload[];
  onRemoveFile: (path: string) => void;
  onDismissUpload: (id: number) => void;
  onAttach: () => void;
  /** Files pasted from the clipboard (screenshots); they have no path yet. */
  onPasteFiles: (files: File[]) => void;
  /** What `@` offers: the folder's files, and the workspace's bots, sessions, worktrees and the user's browser tabs. */
  projectFiles: ProjectFile[];
  resolvePath: (path: string) => string | null;
  /** The machine those files are on. */
  envId: string;
  /** The machine the attached files are on, when it is another one. */
  filesEnv?: string | undefined;
  agents: readonly Session[];
  worktrees: readonly TreeMention[];
  tabs?: readonly TabMention[];
  /** What `/` offers. A provider's commands only open a message; Crew's actions and skills go anywhere. */
  commands: readonly CommandEntry[];
  /** A `/` has started to be typed: the caller can read its commands again. */
  onSlash?: () => void;
  /** A Crew action the well does not run itself (it runs model, effort, access and fast). */
  onAction?: (name: string) => void;
  /** Crew actions that cannot run now, each with why: the menu shows them dimmed, and picking one does nothing. */
  unavailable?: Readonly<Record<string, string>> | undefined;
  /** The provider whose CLI and plugins the menu's closed row holds the skills of. */
  provider?: string | undefined;
  /** The chips; absent, the well has none. */
  choice?: AgentChoice | undefined;
  onChoice?: ((next: AgentChoice) => void) | undefined;
  lockProvider?: boolean;
  /** Whether ⌥W may open the worktree picker: a session that has started cannot move. */
  movable?: boolean;
  placeholder: string;
  label: string;
  roomy?: boolean;
  canSend: boolean;
  /** ↵ or the button with something to send; `wait` is ⌘↵. */
  onSend: (wait: boolean) => void;
  /** The chips as they are, shown and not offered: a sub-agent runs what it was started with. */
  lockedChoice?: AgentChoice | undefined;
  /** The right end of the toolbar, after the access chip: the send button and what goes with it. */
  trailing: ReactNode;
  /** On the form, for what looks it up: `data-session`. */
  session?: string;
};

const NO_TABS: readonly TabMention[] = [];
const NO_PICKS: readonly string[] = [];

export function PromptWell({
  ref,
  draft,
  onDraft,
  files,
  picked: kept = NO_PICKS,
  onPickPath,
  uploads,
  onRemoveFile,
  onDismissUpload,
  onAttach,
  onPasteFiles,
  projectFiles,
  resolvePath,
  envId,
  filesEnv,
  agents,
  worktrees,
  tabs = NO_TABS,
  commands,
  onSlash,
  onAction,
  unavailable,
  provider,
  choice,
  onChoice,
  lockProvider = false,
  movable = true,
  placeholder,
  label,
  roomy = false,
  canSend,
  onSend,
  lockedChoice,
  trailing,
  session,
}: Props) {
  const field = useRef<PromptHandle>(null);
  useImperativeHandle(ref, () => ({
    focus: () => field.current?.focus(),
    read: () => field.current?.read() ?? { value: draft, from: draft.length, to: draft.length },
    select: (at: number) => field.current?.select(at),
    apply: (edit) => field.current?.apply(edit),
    coordsAt: (at: number) => field.current?.coordsAt(at) ?? null,
  }));

  // The caret is what decides whether an `@` is being typed; it moves without the text changing.
  const [cursor, setCursor] = useState(0);
  const [active, setActive] = useState(0);
  const { mention, indexed, results } = useMentionMenu(draft, cursor, projectFiles, resolvePath, envId);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const known = useMemo(() => new Set([...indexed.map((file) => file.relative), ...picked, ...kept]), [indexed, picked, kept]);
  // The picks of a draft from before this window are remembered again, so the message that names them sends them.
  useEffect(() => {
    for (const relative of kept) {
      const path = resolvePath(relative);
      if (path) rememberMention(path);
    }
  }, [kept, resolvePath]);

  // An `@` names a bot or a session of the workspace, a worktree of its repo, or a tab of the user's browser;
  // its chip wears the menu's icon.
  const agentIcons = useAgentIcons(agents);
  const chipAgents = useMemo(
    () => [
      ...agents.map((agent) => ({ name: agent.name, icon: agentIcons.get(agent.id), kind: mentionKind(agent.kind) })),
      ...worktrees.map((tree) => ({ name: tree.name, kind: "worktree" })),
      ...tabs.map((tab) => {
        const host = siteHost(tab.url);
        return { name: tab.name, kind: "tab", ...(host && { icon: { src: siteIconUrl(host), mask: false } }) };
      }),
    ],
    [agents, agentIcons, worktrees, tabs],
  );
  // A name may have spaces, as a session's does: the `@` for names reads past them, where a path's stops.
  const names = useMemo(() => [...agents, ...worktrees, ...tabs], [agents, worktrees, tabs]);
  const named = nameMentionAt(draft, cursor, names);
  // The menu's last rows turn the `@` into a search of the files alone, the worktrees alone or the tabs alone;
  // a path being typed is a file search already, and with nothing else to name the `@` is only for files.
  const [sub, setSub] = useState<{ at: number; kind: "files" | "trees" | "tabs" } | null>(null);
  const searchingFiles =
    mention !== null &&
    ((sub?.kind === "files" && sub.at === mention.start) || mention.query.includes("/") || names.length === 0);
  const fileMention = searchingFiles ? mention : null;
  const inTrees = !searchingFiles && named !== null && sub?.kind === "trees" && sub.at === named.start;
  const inTabs = !searchingFiles && named !== null && sub?.kind === "tabs" && sub.at === named.start;
  const inGroup = inTrees || inTabs;
  const query = named?.query ?? "";
  const listsNames = named !== null && !searchingFiles;
  const agentResults = useMemo(
    () => (listsNames && !inGroup ? searchAgents(query, agents, query ? 5 : 4) : []),
    [listsNames, inGroup, query, agents],
  );
  // Once something is typed, the worktrees, tabs and files that match follow the agents.
  const treeResults = useMemo(
    () => (listsNames && !inTabs ? searchTrees(query, worktrees, inTrees ? 8 : query ? 3 : 0) : []),
    [listsNames, inTrees, inTabs, query, worktrees],
  );
  const tabResults = useMemo(
    () => (listsNames && !inTrees ? searchTabs(query, tabs, inTabs ? 8 : query ? 3 : 0) : []),
    [listsNames, inTrees, inTabs, query, tabs],
  );
  const spaced = /\s/.test(query);
  // A name with a space in it stays a mention while something answers it, so a sentence after an `@` closes it.
  const treeMention = inTrees && (!spaced || treeResults.length > 0) ? named : null;
  const tabMention = inTabs && (!spaced || tabResults.length > 0) ? named : null;
  const fileHits = listsNames && !inGroup && mention?.query ? results.slice(0, 4) : [];
  // Once something is typed the menu is its matches alone, and with none it closes; before, it offers its
  // Files, Worktrees and Tabs rows.
  const agentMention =
    listsNames && !inGroup && (!query || agentResults.length + treeResults.length + tabResults.length + fileHits.length > 0)
      ? named
      : null;
  const more: Array<"files" | "trees" | "tabs"> = query
    ? []
    : ["files", ...(worktrees.length > 0 ? (["trees"] as const) : []), ...(tabs.length > 0 ? (["tabs"] as const) : [])];

  // The same for a `/`: a provider's commands only open a message, so the menu depends on where the slash is.
  const slash = mention || agentMention || treeMention || tabMention ? null : slashAt(draft, cursor);
  const slashStarts = slash ? opensMessage(draft, slash.start) : false;
  // The closed row, once opened, stays open for the slash that opened it.
  const [moreAt, setMoreAt] = useState<number | null>(null);
  const moreOpen = slash !== null && moreAt === slash.start;
  const slashResults = useMemo(
    () => (slash ? slashRows(commands, slash.query, slashStarts, moreOpen) : []),
    [slash?.query, slashStarts, commands, moreOpen], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const typingSlash = slash !== null;
  const onSlashNow = useRef(onSlash);
  useEffect(() => {
    onSlashNow.current = onSlash;
  });
  useEffect(() => {
    if (typingSlash) onSlashNow.current?.();
    // A menu that closed takes its opened row with it: the next `/` opens folded again.
    else setMoreAt(null);
  }, [typingSlash]);
  // The agents' menu has more rows than its matches: Files, Worktrees when the repo has any, Tabs when the
  // browser has some.
  const choices = fileMention
    ? results.length
    : treeMention
      ? treeResults.length
      : tabMention
        ? tabResults.length
        : agentMention
          ? agentResults.length + treeResults.length + tabResults.length + fileHits.length + more.length
          : slashResults.length;
  // The open picker hangs from the character that opened it, and stays there as the query is typed.
  const well = useRef<HTMLFormElement>(null);
  const trigger =
    (fileMention ?? treeMention ?? tabMention ?? agentMention)?.start ?? (slashResults.length > 0 ? slash?.start : undefined) ?? null;
  const pickerLeft = usePickerAnchor(field, well, trigger);

  const model = useRef<Opener>(null);
  const effort = useRef<Opener>(null);
  const access = useRef<Opener>(null);
  const movableNow = useRef(movable);
  useEffect(() => {
    movableNow.current = movable;
  });
  // What the picker keys open, from this well and from a picker it opened.
  const pickers = useMemo<PromptPickers>(
    () => ({
      has: (letter) => letter === "P" || (movableNow.current && hasWorktreePicker()),
      open: (letter) => (letter === "P" ? model.current?.open() : openWorktreePicker()),
    }),
    [],
  );
  const stepEffort = () => {
    if (!choice || !onChoice) return false;
    const fitted = fitChoice(choice);
    const next = nextEffort(selectedEffort(fitted.provider, fitted.model, fitted.effort), effortsOf(fitted.provider, fitted.model));
    if (next) onChoice(fitChoice({ ...fitted, effort: next }));
    return true;
  };
  const stepNow = useRef(stepEffort);
  useEffect(() => {
    stepNow.current = stepEffort;
  });
  const prompt = useMemo<Prompt>(
    () => ({ pickers, element: () => well.current, field: () => field.current, stepEffort: () => stepNow.current() }),
    [pickers],
  );
  useEffect(() => registerPrompt(prompt), [prompt]);

  // The draft has just changed: the caret goes where the change left it once the field has the new text.
  const place = (at: number, then?: () => void) => {
    requestAnimationFrame(() => {
      field.current?.select(at);
      setCursor(at);
      then?.();
    });
  };

  // ↵ and a click finish the mention and close the menu; ⇥ on a folder goes into it instead.
  const pick = (file: ProjectFile, into = false) => {
    const el = field.current;
    if (!el) return;
    const next = completeMention(draft, el.read().from, file, { into });
    if (!next) return;
    rememberMention(file.path);
    setPicked((list) => (list.includes(file.relative) ? list : [...list, file.relative]));
    onPickPath?.(file.relative);
    onDraft(next.text);
    setActive(0);
    place(next.cursor);
  };

  const searchFiles = () => {
    const at = (mention ?? named)?.start;
    if (at === undefined) return;
    // A name with a space in it is no path: the file search starts over from the `@`.
    if (!mention && named) {
      const next = draft.slice(0, named.start + 1) + draft.slice(named.end);
      onDraft(next);
      place(named.start + 1);
    }
    setSub({ at, kind: "files" });
    setActive(0);
  };

  const listGroup = (kind: "trees" | "tabs") => {
    if (!named) return;
    setSub({ at: named.start, kind });
    setActive(0);
  };
  const openRow = (row: "files" | "trees" | "tabs") => (row === "files" ? searchFiles() : listGroup(row));

  const pickAgent = (agent: Session | TreeMention | TabMention) => {
    const at = treeMention ?? tabMention ?? agentMention;
    if (!at) return;
    const next = completeAgentMention(draft, at, agent);
    setSub(null);
    onDraft(next.text);
    setActive(0);
    place(next.cursor);
  };

  // A command or skill stays in the draft as `/name `; a Crew action runs and leaves nothing. The closed row
  // opens in place, and an action that cannot run now stays where it is.
  const pickSlash = (row: SlashRow) => {
    if (row.kind === "more") {
      if (slash) setMoreAt(slash.start);
      return;
    }
    const { entry } = row;
    if (entry.kind === "crew" && unavailable?.[entry.name]) return;
    const el = field.current;
    if (!el) return;
    const acts = entry.kind === "crew";
    const at = el.read().from;
    const next = acts ? removeSlash(draft, at) : completeSlash(draft, at, entry);
    if (!next) return;
    onDraft(next.text);
    setActive(0);
    // A menu it opens takes the focus, so it opens after the field has had it.
    place(next.cursor, acts ? () => runAction(entry.name) : undefined);
  };

  const runAction = (name: string) => {
    if (name === "model") model.current?.open();
    else if (name === "effort") effort.current?.open();
    else if (name === "access") access.current?.open();
    else if (name === "fast") {
      const next = choice && toggledFast(choice);
      if (next) onChoice?.(next);
    } else onAction?.(name);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const el = field.current;
    if (choices > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActive((index) => (index + step + choices) % choices);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        const at = Math.min(active, choices - 1);
        if (fileMention) pick(results[at]!, event.key === "Tab");
        else if (treeMention) pickAgent(treeResults[at]!);
        else if (tabMention) pickAgent(tabResults[at]!);
        else if (agentMention) {
          const listed = [...agentResults, ...treeResults, ...tabResults];
          const target = listed[at];
          const file = fileHits[at - listed.length];
          const row = more[at - listed.length - fileHits.length];
          if (target) pickAgent(target);
          else if (file) pick(file, event.key === "Tab");
          else if (row) openRow(row);
        } else pickSlash(slashResults[at]!);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        // Out of the files or worktrees it went into, back to the agents; from there, the menu closes.
        if ((fileMention && sub?.at === fileMention.start) || treeMention || tabMention) {
          setSub(null);
          setActive(0);
        } else setCursor(-1);
        return;
      }
    }
    // Lists carry on and indent as you type; the text stays plain markdown. Enter still sends, even on a
    // list item: the key that writes a new line here is ⇧↵, so that is the one that continues the list
    // (and ends it on an empty item). Making ↵ continue instead would change what ↵ means mid-message.
    if (el && !event.isComposing && !event.altKey && !event.metaKey && !event.ctrlKey) {
      const { value, from: selectionStart, to: selectionEnd } = el.read();
      if (event.key === "Backspace" && !event.shiftKey) {
        const edit = removeListMarker(value, selectionStart, selectionEnd);
        if (edit) {
          event.preventDefault();
          el.apply(edit);
          return;
        }
      }
      if (event.key === "Enter" && event.shiftKey) {
        const edit = continueList(value, selectionStart, selectionEnd);
        if (edit) {
          event.preventDefault();
          el.apply(edit);
          return;
        }
      }
      // Tab indents a list item; ⇧Tab outdents one that is indented, and otherwise steps the modes below.
      if (event.key === "Tab" && (event.shiftKey ? onIndentedListLine(value, selectionStart) : onListLine(value, selectionStart))) {
        // A first item has nothing to go under: Tab does nothing there, and does not leave the field.
        const edit = indentList(value, selectionStart, selectionEnd, event.shiftKey ? -1 : 1);
        if (edit || !event.shiftKey) {
          event.preventDefault();
          if (edit) el.apply(edit);
          return;
        }
      }
    }
    // ⌥P opens the model picker, as in Claude Code; ⌥W the worktree, while the session can still move.
    const letter = promptLetter(event);
    if (letter && pickers.has(letter)) {
      event.preventDefault();
      pickers.open(letter);
      return;
    }
    // ⇧Tab steps the effort levels; access stays a deliberate pick.
    if (event.key === "Tab" && event.shiftKey && stepEffort()) {
      event.preventDefault();
      return;
    }
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (canSend) onSend(event.metaKey || event.ctrlKey);
  };

  // What the plus menu types for you: an `@` or a `/` at the caret, so the pickers open as if typed.
  const typeAtCaret = (mark: string) => {
    const at = mark === "/" && draft.trim() === "" ? 0 : (field.current?.read().from ?? draft.length);
    const before = mark === "/" && at === 0 ? "" : draft.slice(0, at);
    const gap = before.length > 0 && !/\s$/.test(before) ? " " : "";
    onDraft(`${before}${gap}${mark}${draft.slice(at)}`);
    setActive(0);
    // The menu hands the focus back to its trigger as it closes: the caret goes in after that.
    window.setTimeout(() => place(before.length + gap.length + 1), 40);
  };

  return (
    <form
      ref={well}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) onSend(false);
      }}
      onFocusCapture={() => activatePrompt(prompt)}
      data-composer
      data-session={session}
      className="ds-composer"
      {...(roomy ? { "data-roomy": "" } : {})}
    >
      {fileMention && (
        <MentionPicker
          results={results}
          active={Math.min(active, Math.max(0, results.length - 1))}
          onHover={setActive}
          onPick={pick}
          left={pickerLeft}
        />
      )}
      {treeMention && (
        <TreePicker
          results={treeResults}
          active={Math.min(active, Math.max(0, treeResults.length - 1))}
          onHover={setActive}
          onPick={pickAgent}
          left={pickerLeft}
        />
      )}
      {tabMention && (
        <TabPicker
          results={tabResults}
          active={Math.min(active, Math.max(0, tabResults.length - 1))}
          onHover={setActive}
          onPick={pickAgent}
          left={pickerLeft}
        />
      )}
      {agentMention && (
        <AgentPicker
          results={agentResults}
          trees={treeResults}
          tabs={tabResults}
          files={fileHits}
          more={more}
          active={Math.min(active, choices - 1)}
          onHover={setActive}
          onPick={pickAgent}
          onPickFile={pick}
          onMore={openRow}
          left={pickerLeft}
        />
      )}
      {slashResults.length > 0 && (
        <SlashPicker
          results={slashResults}
          unavailable={unavailable}
          provider={provider}
          active={Math.min(active, slashResults.length - 1)}
          onHover={setActive}
          onPick={pickSlash}
          left={pickerLeft}
        />
      )}
      {(files.length > 0 || uploads.length > 0) && (
        <div className="px-1.5">
          <ChatEnvContext value={filesEnv ?? envId}>
            <AttachmentStrip files={files} onRemove={onRemoveFile} uploads={uploads} onDismissUpload={onDismissUpload} />
          </ChatEnvContext>
        </div>
      )}
      <div className="ds-composer-text">
        <PromptEditor
          ref={field}
          roomy={roomy}
          value={draft}
          placeholder={placeholder}
          label={label}
          known={known}
          agents={chipAgents}
          entries={commands}
          onChange={(value, caret) => {
            onDraft(value);
            setCursor(caret);
            setActive(0);
            // The file, worktree or tab search lasts as long as the `@` it was opened for.
            if (sub) {
              const open = sub.kind === "files" ? mentionAt(value, caret) : nameMentionAt(value, caret, names);
              if (open?.start !== sub.at) setSub(null);
            }
          }}
          onCaret={setCursor}
          onKeyDown={onKeyDown}
          onPasteFiles={onPasteFiles}
        />
      </div>
      <div className="flex h-8 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <AttachMenu onAttach={onAttach} onMention={() => typeAtCaret("@")} onCommand={() => typeAtCaret("/")} />
          {lockedChoice && (
            <div className="ds-model-group" inert title="Set when it was started">
              <ModelControls lockProvider value={lockedChoice} onChange={() => undefined} />
            </div>
          )}
          {choice && onChoice && (
            <div className="ds-model-group">
              <ModelControls lockProvider={lockProvider} value={choice} onChange={onChoice} openers={{ model, effort }} effortKey />
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {choice && onChoice && (
            <div className="ds-access">
              <AccessPicker ref={access} provider={choice.provider} value={choice.access} onChange={(next) => onChoice({ ...choice, access: next })} />
            </div>
          )}
          {trailing}
        </div>
      </div>
    </form>
  );
}
