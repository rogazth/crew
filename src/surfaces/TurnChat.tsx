import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { callsOfEntry } from "../lib/subagent";
import { useBackgroundPanel } from "../hooks/useBackgroundPanel";
import { useCommands as useShortcuts } from "../hooks/useCommand";
import { useCommands } from "../hooks/useCommands";
import { useDefaultAgent } from "../hooks/useDefaultAgent";
import { showLetter, useAgentLetters, useChatLetters, usePending } from "../hooks/useLetters";
import { useMarkSeen } from "../hooks/useMarkSeen";
import { useThread } from "../hooks/useThread";
import { useHeldSends } from "../hooks/useHeldSends";
import { drafts, useDraft } from "../hooks/useDraft";
import { onAgentRequest, peekAgentRequest, takeAgentRequest } from "../lib/agentRoute";
import { answer, pass, respond, send, stop } from "../lib/turnRuntime";
import { mailboxDispose, pickFiles, setSessionOptions, switchSessionProvider, updateSession, writeTempFile } from "../lib/api";
import { attachedFrom } from "../lib/attachments";
import { envOfSession, focusEnv } from "../lib/client/registry";
import { LOCAL } from "../lib/client/route";
import { extensionFor, pathSource, upload } from "../lib/upload";
import { markedCalls, turnTray } from "../lib/background";
import { commandEntryId, conversationsOf, isAgentEntry, type PanelEntry } from "../lib/backgroundPanel";
import type { ThreadRef } from "../lib/letters";
import { descendantsOf, queuedLetters, sessionParty, withLetters } from "../lib/letters";
import { answerAccess, isTheirs, useAccessRequests, useUserAccess } from "./browser/useBrowserAccess";
import { FIRST, sessionDraftKey } from "../lib/drafts";
import { takeFirstPrompt } from "../lib/firstPrompt";
import { linkMentions, mentionedAgents, mentionedTrees, treeMentions } from "../lib/agentMentions";
import { mentionedFiles, mentionTokens, wasPicked } from "../lib/mentions";
import { mentionedTabs, rememberTabs, type TabMention } from "../lib/tabMentions";
import { dispatchOf } from "../lib/slashCommands";
import { sameQueue, transcriptPending, userQueue, whileWorkingOf } from "../lib/queue";
import type { AgentChoice } from "../lib/providers";
import { BackgroundContext, WorkContext, ChatContext, LetterContext, useChatActions, type BackgroundScope, type LetterScope } from "./chat/context";
import { useFileDrop } from "../hooks/useFileDrop";
import type { Answers, ApprovalDecision, AttachedFile } from "../lib/blocks";
import type { Session } from "../lib/types";
import type { PanelScope } from "./chat/Panel";
import type { QueueScope } from "./chat/Queue";
import { AgentList } from "./chat/AgentList";
import type { AgentNoticeItem, AgentsLine } from "./chat/ComposerParts";
import { DefaultChatSurface } from "./chat/DefaultChatSurface";
import { SidePanel } from "./chat/SidePanel";
import { AgentView, type Crumb } from "./chat/AgentView";
import { Thread } from "./chat/Thread";
import { useRepoTrees } from "./chat/where";
import type { PromptHandle } from "./chat/PromptEditor";

type Props = {
  session: Session;
  /** Every session, for its children, and for whoever its letters name. */
  sessions: readonly Session[];
  cwd: string;
  active: boolean;
  /**
   * Set when this chat is the body of an agent's thread: the sessions above it,
   * outermost first. The thread's header says whose it is, Esc goes back instead of stopping its turn, and what it opens in
   * place stacks on the thread.
   */
  trail?: readonly Crumb[];
  /** The thread has no composer: the agent exited. */
  readOnly?: boolean;
  /** A letter the thread opens scrolled to. */
  focusLetter?: string;
};

const NO_TABS: readonly TabMention[] = [];

/** The pane a thread covers: the outermost chat's, so a thread opened from inside another covers it whole. */
const PaneContext = createContext<HTMLElement | null>(null);

export function TurnChat({ session, sessions, cwd, active, trail, readOnly = false, focusLetter }: Props) {
  const embedded = trail !== undefined;
  const { blocks: held, ready, working, more, loadingEarlier, loadEarlier, focusId, waitingCards } = useThread(session.id, active);
  // What is being written to this session is its draft, kept by its id: it is here again after the tab or
  // the thread closes, after a reload, and in a fresh session that replaces this one in another worktree.
  const draftKey = sessionDraftKey(session.id);
  const { text: draft, files, picked, setText: setDraft, setFiles, pick } = useDraft(draftKey, envOfSession(session.id));
  /** Bumped by each message the user sends: the transcript goes back to its foot. */
  const [sent, setSent] = useState(0);
  const field = useRef<PromptHandle>(null);
  const pane = useRef<HTMLDivElement | null>(null);
  const [paneEl, setPaneEl] = useState<HTMLElement | null>(null);
  const bindPane = useCallback((el: HTMLDivElement | null) => {
    pane.current = el;
    setPaneEl(el);
  }, []);
  const outerPane = useContext(PaneContext);
  const host = outerPane ?? paneEl;
  const actions = useChatActions();
  const { files: projectFiles, openSession, processes, openProcessRun } = actions;
  const letters = useChatLetters(session, sessions, held);
  // What waits in its box, all of it under the turn that is running: others' letters, the user's steers and their messages for the next turn.
  const pending = usePending(session.id, true);
  // An agent's thread also has what was said to it that its transcript has no place for.
  const told = useAgentLetters(embedded ? session.id : null, trail?.at(-1)?.id);
  const blocks = useMemo(
    () => [...(embedded ? withLetters(held, told, session.id) : held), ...queuedLetters(transcriptPending(pending), held)],
    [embedded, held, pending, session.id, told],
  );
  // A session with history draws nothing until it is read: drawn early, its empty chat (the intro, the
  // composer centred) would show for a beat and then jump away as the transcript lands.
  const settling = !ready && held.length === 0 && (!!session.providerSessionId || (session.cursor ?? 0) > 0);
  // Read again with every block that streams in, and the same list nearly always: a new one would redraw the whole thread's consumers of the queue.
  const queued = useMemo(() => userQueue(pending, held), [held, pending]);
  const [kept, keep] = useState(queued);
  if (!sameQueue(kept, queued)) keep(queued);
  const waiting = sameQueue(kept, queued) ? kept : queued;
  const whileWorking = whileWorkingOf(session.provider);
  const panel = useBackgroundPanel(session, sessions, processes);
  const menu = useCommands(session.id);
  const commands = useMemo(() => turnTray(panel.board), [panel.board]);
  // One thing over the transcript at a time: a pair's thread, or an entry of the background panel.
  const [output, setOutput] = useState<{ sessionId: string; id: string; focus?: string } | null>(null);
  // Everyone this chat has worked with, in the right panel, under whichever agent is open there.
  const [listOpen, setListOpen] = useState(false);
  const [panelEl, setPanelEl] = useState<HTMLElement | null>(null);
  const shown = output?.sessionId === session.id ? panel.all.find((entry) => entry.id === output.id) : undefined;
  const { closeThread, openThread: openLetters } = letters;
  const openEntry = useCallback(
    (entry: PanelEntry, focus?: string) => {
      const { source } = entry;
      // A process has a tab of its own: the panel leaves the chat to it.
      if (source.type === "process") {
        const process = processes.find((row) => row.id === source.id);
        if (process) openProcessRun(process, source.worktree);
        return;
      }
      closeThread();
      setListOpen(false);
      setOutput({ sessionId: session.id, id: entry.id, ...(focus ? { focus } : {}) });
    },
    [closeThread, openProcessRun, processes, session.id],
  );
  // An agent opens in place, from wherever it is named: an entry of the work, or a session by its id.
  const openThread = useCallback(
    (ref: ThreadRef) => {
      setOutput(null);
      setListOpen(false);
      openLetters(ref);
    },
    [openLetters],
  );
  const allEntries = panel.all;
  const openAgent = useCallback(
    (target: string, options?: { focus?: string }) => {
      const entry = allEntries.find((one) => one.id === target || one.id === `session:${target}`);
      if (entry) return openEntry(entry, options?.focus);
      // A bot only has conversations: its name opens the letters between it and this chat.
      const other = sessions.find((row) => row.id === target);
      if (other?.kind === "bot") {
        return openThread({ a: letters.owner, b: sessionParty(other), ...(options?.focus ? { focus: options.focus } : {}) });
      }
      openSession(target);
    },
    [allEntries, letters.owner, openEntry, openSession, openThread, sessions],
  );
  // A subagent opened from outside (a notification, the sidebar, a restored tab) arrives as a request for this chat.
  const takeRequest = useCallback(() => {
    const request = peekAgentRequest(session.id);
    if (!request) return;
    // Its row may not have arrived yet: the request waits for the next list.
    const entry = allEntries.find((one) => one.id === `session:${request.childId}`);
    if (!entry) return;
    takeAgentRequest(session.id);
    openEntry(entry, request.focus);
  }, [allEntries, openEntry, session.id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a request made before this chat showed
    takeRequest();
    return onAgentRequest(takeRequest);
  }, [takeRequest]);
  const agents = useMemo(
    () => sessions.filter((row) => row.workspaceId === session.workspaceId && row.id !== session.id),
    [sessions, session.workspaceId, session.id],
  );
  const trees = useRepoTrees(cwd);
  const worktrees = useMemo(() => treeMentions(trees), [trees]);
  // The user's pages, for `@`, unless their browser is off for agents: a tab named then is one nobody could use.
  const [browserAccess] = useUserAccess();
  const [tabNames, setTabNames] = useState<readonly TabMention[]>(NO_TABS);
  const knownTabs = rememberTabs(actions.browserTabs ?? NO_TABS, tabNames);
  if (knownTabs !== tabNames) setTabNames(knownTabs);
  const tabs = browserAccess === "never" ? NO_TABS : tabNames;
  const chatActions = useMemo(() => ({ ...actions, openAgent, agents, worktrees, tabs }), [actions, openAgent, agents, worktrees, tabs]);
  const openOutput = useCallback(
    (commandId: string) => {
      closeThread();
      setOutput({ sessionId: session.id, id: commandEntryId(commandId) });
    },
    [closeThread, session.id],
  );
  const openLetter = !embedded && output?.sessionId === session.id ? output.focus : undefined;
  const letterScope = useMemo<LetterScope>(() => ({ ...letters.scope, openThread, inThread: embedded, openLetter }), [embedded, letters.scope, openLetter, openThread]);
  const backgroundScope = useMemo<BackgroundScope>(() => ({ calls: markedCalls(commands), open: openOutput }), [commands, openOutput]);

  // Opening the tab means "talk to this session"; the caret should already be there.
  useEffect(() => {
    if (active) field.current?.focus();
  }, [active]);

  // Opened from a letter: the thread starts at the block carrying it.
  useEffect(() => {
    if (focusLetter && ready) showLetter(pane.current, focusLetter, !embedded);
  }, [embedded, focusLetter, ready]);

  // What home's composer wrote before the session existed is its first turn. Until the daemon takes it, the
  // words are this session's draft on its way; refused, they are in this composer.
  useEffect(() => {
    const first = takeFirstPrompt(session.id);
    if (!first) return;
    const key = sessionDraftKey(session.id);
    void send(session, cwd, first.text, first.files, { taken: (ok) => (ok ? drafts.sent(key, FIRST) : drafts.giveBack(key, FIRST)) });
  }, [cwd, session]);

  const addPaths = useCallback((paths: string[]) => {
    if (paths.length === 0) return;
    setFiles((prev) => {
      const seen = new Set(prev.map((file) => file.path));
      const next: AttachedFile[] = [];
      for (const path of paths) {
        if (seen.has(path)) continue;
        seen.add(path);
        next.push(attachedFrom(path));
      }
      return [...prev, ...next];
    });
    field.current?.focus();
  }, [setFiles]);

  /**
   * How a message goes to the agent: its text with the agents it names, how it goes while a turn runs, what
   * it mentions. `draft` is the id its words are kept under until the daemon takes it; a choice picked from
   * a bot's offer has none, since nobody typed it.
   */
  type Outgoing = { text: string; mode: "steer" | "queue" | undefined; asked: { mentions: string[]; command?: string; skills: string[] }; draft: string | null };
  // The daemon took it, and its draft goes; it did not, and its words and files are the composer's again,
  // ahead of whatever was written since.
  const settle = useCallback(
    (message: string | null, ok: boolean, attached?: AttachedFile[]) => {
      if (!message) return;
      if (ok) drafts.sent(draftKey, message);
      else drafts.giveBack(draftKey, message, attached);
    },
    [draftKey],
  );
  // A message held for its uploads goes when they land: into the turn or after it, as the daemon sees fit then.
  const deliverHeld = useCallback(
    async (out: Outgoing, attached: AttachedFile[]) => {
      const ok = await pass(session, cwd, out.text, attached, out.mode ?? "queue", out.asked);
      settle(out.draft, ok, attached);
      return ok;
    },
    [cwd, session, settle],
  );
  // An upload of a held message failed, or the chat closed while it waited: it goes back to the composer.
  const restoreHeld = useCallback((_text: string, attached: AttachedFile[], out: Outgoing) => settle(out.draft, false, attached), [settle]);
  // Dropped by the user, a held message leaves nothing to keep.
  const dropHeld = useCallback((out: Outgoing) => settle(out.draft, true), [settle]);
  const {
    uploads,
    start: startUploads,
    dismiss: dismissUpload,
    uploading,
    holding,
    hold,
    cancel: cancelHeld,
    blocks: heldBlocks,
    heldUploads,
  } = useHeldSends<Outgoing>({ addPaths, restore: restoreHeld, dropped: dropHeld, deliver: deliverHeld, ready });
  // A message waiting on its uploads sits at the transcript's foot, under what the box already holds.
  const shownBlocks = useMemo(() => (heldBlocks.length > 0 ? [...blocks, ...heldBlocks] : blocks), [blocks, heldBlocks]);

  // A file the machine in front cannot read from this Mac's disk goes to its temp dir first, with how far it got.
  const uploadFiles = useCallback(
    (list: File[]) => {
      const env = focusEnv();
      startUploads(
        list.map((file) => ({
          name: file.name || "pasted file",
          size: file.size,
          file,
          run: (onProgress, signal) => writeTempFile(file, env, onProgress, signal),
        })),
      );
    },
    [startUploads],
  );

  const attach = useCallback(async () => {
    const paths = await pickFiles();
    const env = focusEnv();
    if (env === LOCAL) return addPaths(paths);
    // The picker names files on this Mac; a remote workspace needs them on its own machine.
    for (const path of paths) {
      const source = await pathSource(path).catch(() => null);
      if (!source) continue;
      startUploads([{ name: source.name, size: source.size, run: (onProgress, signal) => upload(source, env, extensionFor(source.name), onProgress, signal) }]);
    }
  }, [addPaths, startUploads]);

  const over = useFileDrop(pane, addPaths, uploadFiles);

  // Nobody has talked to a session of the user's yet: it can still be another provider's CLI.
  const fresh = session.kind === "terminal" && ready && held.length === 0 && pending.length === 0 && !working;
  // A bot is an identity, not a CLI: between turns it moves to another provider, which starts it a new conversation.
  const botSwitch = session.kind === "bot" && ready && !working;
  const { update: remember } = useDefaultAgent();
  // Each turn starts its CLI from the row: the next one runs what the chips say.
  // A pick is also what the next new session starts with.
  const changeOptions = useCallback(
    (next: AgentChoice) => {
      remember(next);
      const options = {
        model: next.model,
        effort: next.effort,
        serviceTier: next.serviceTier ?? "",
        autonomy: next.access,
      };
      if (next.provider === session.provider) void setSessionOptions(session.id, options).catch(() => {});
      else if (fresh) void switchSessionProvider(session.id, { provider: next.provider, ...options }).catch(() => {});
      else if (botSwitch)
        void updateSession(session.id, {
          name: session.name,
          provider: next.provider,
          model: next.model,
          description: session.description,
          notifications: session.notifications,
          autonomy: next.access,
        })
          .then(() => setSessionOptions(session.id, options))
          .catch(() => {});
    },
    [botSwitch, fresh, remember, session],
  );

  const submit = useCallback(
    (mode?: "steer" | "queue") => {
      const text = draft.trim();
      if ((!text && files.length === 0 && !uploading) || !ready) return;
      // A message while it works goes into the turn or after it.
      if (working && !mode) return;
      const attached = files;
      const mentions = mentionedFiles(text, projectFiles).map((file) => file.path);
      // A folder, or a file the index leaves out, goes too when it was picked from the menu.
      for (const token of mentionTokens(text)) {
        const path = actions.resolvePath(token)?.replace(/\/+$/, "");
        if (path && wasPicked(path) && !mentions.includes(path)) mentions.push(path);
      }
      const { command, skills } = dispatchOf(text, menu?.entries ?? []);
      const asked = { mentions, ...(command ? { command } : {}), skills };
      // The agents, worktrees and tabs it names go as links to their ids and paths, which the agent acts on; a command's arguments take none.
      const sent = command
        ? text
        : linkMentions(text, mentionedAgents(text, agents), mentionedTrees(text, worktrees, agents), mentionedTabs(text, tabs, [...agents, ...worktrees]));
      // The composer empties now; the words stay stored until the daemon has taken the message.
      const message = drafts.send(draftKey);
      setSent((count) => count + 1);
      // Files still uploading: it waits for them, and whatever is sent after it waits behind it.
      if (uploading || holding) return hold(text, attached, { text: sent, mode, asked, draft: message });
      // What is held after a stop goes with the next message: the daemon queues it behind them.
      if (working || waiting.length > 0) void pass(session, cwd, sent, attached, mode ?? "queue", asked).then((ok) => settle(message, ok));
      else void send(session, cwd, sent, attached, { ...asked, taken: (ok) => settle(message, ok) });
    },
    [actions, agents, cwd, draft, draftKey, files, hold, holding, menu, projectFiles, ready, session, settle, uploading, waiting.length, whileWorking, working, worktrees, tabs],
  );

  // A choice a bot offered, picked: its words go as a message of the user's, steered or queued like one they typed.
  // The composer keeps its draft and its files.
  const pickChoice = useCallback(
    async (label: string) => {
      if (!ready || (working && !whileWorking)) return false;
      setSent((count) => count + 1);
      const asked = { mentions: [], skills: [] };
      const mode = working || waiting.length > 0 ? (working ? whileWorking : "queue") : undefined;
      // Behind a message still waiting for its uploads, which it does not take with it.
      if (holding) {
        hold(label, [], { text: label, mode, asked, draft: null }, { alone: true });
        return true;
      }
      return mode ? pass(session, cwd, label, [], mode, asked) : send(session, cwd, label, [], asked);
    },
    [cwd, hold, holding, ready, session, waiting.length, whileWorking, working],
  );

  const conversations = useMemo(() => conversationsOf(letters.pairs, letters.owner), [letters.pairs, letters.owner]);
  // Agents are the clip's and the right panel's; the sheet keeps what they left running.
  const work = useMemo<PanelScope>(
    () => ({
      entries: panel.entries.filter((entry) => !isAgentEntry(entry)),
      failed: panel.failed,
      onOpen: openEntry,
      onStop: panel.stop,
      onClear: panel.clear,
    }),
    [openEntry, panel.clear, panel.entries, panel.failed, panel.stop],
  );

  const agentEntries = useMemo(() => panel.all.filter(isAgentEntry), [panel.all]);
  const openedId = output?.sessionId === session.id ? output.id : null;
  const accessRequests = useAccessRequests();
  const notices = useMemo<AgentNoticeItem[]>(() => {
    const opened = openedId?.startsWith("session:") ? openedId.slice("session:".length) : null;
    const entryOf = (id: string) => agentEntries.find((entry) => entry.source.type === "session" && entry.source.id === id);
    // What every subagent under this chat asks of the person, however deep: what its parent decides is not theirs.
    const asked = descendantsOf(sessions, session.id).flatMap((child): AgentNoticeItem[] => {
      if (child.id === opened) return [];
      const entry = entryOf(child.id);
      const base = { sessionId: child.id, name: child.name, ...(entry ? { entry } : {}) };
      const access = accessRequests.find((request) => request.sessionId === child.id && isTheirs(request));
      if (access) return [{ ...base, key: `access:${access.env}:${access.id}`, asks: "browser", access }];
      const event = child.lastEvent;
      if (child.status !== "needs-input" || !event || event.asksOf === "parent") return [];
      if (event.kind !== "question" && event.kind !== "approval") return [];
      const approval = event.kind === "approval" && event.requestId !== undefined ? { approval: { requestId: event.requestId, title: event.title ?? "" } } : {};
      return [{ ...base, key: `${child.id}@${event.cursor}`, asks: event.kind, ...approval }];
    });
    const told = new Set(asked.map((notice) => notice.sessionId));
    // This chat's own rows: a session it launched that asks, and one that failed and nobody has looked at.
    const own = agentEntries.flatMap((entry): AgentNoticeItem[] => {
      if (entry.id === openedId || entry.source.type !== "session") return [];
      const id = entry.source.id;
      if (told.has(id)) return [];
      const child = sessions.find((row) => row.id === id);
      const asks =
        (entry.kind === "session" ? entry.attention : undefined) ??
        (entry.state === "failed" && child?.lastEvent && child.lastEvent.cursor > (child.userSeen ?? 0) ? "failed" : null);
      if (!asks) return [];
      return [{ key: `${entry.id}@${child?.lastEvent?.cursor ?? entry.startedAt}`, entry, sessionId: id, name: entry.title, asks }];
    });
    return [...asked, ...own];
  }, [accessRequests, agentEntries, openedId, session.id, sessions]);
  const closePanel = useCallback(() => {
    setOutput(null);
    setListOpen(false);
    closeThread();
  }, [closeThread]);
  const showList = useCallback(() => {
    setOutput(null);
    closeThread();
    setListOpen(true);
  }, [closeThread]);
  // One agent at work and nothing else to list: the clip opens it, not a list of one.
  const [first] = agentEntries;
  const sole = agentEntries.length === 1 && conversations.length === 0 && first?.state === "running" && !first.attention ? first : undefined;
  const soleOpen = sole !== undefined && openedId === sole.id;
  const agentsLine = useMemo<AgentsLine>(
    () => ({
      notices,
      agents: agentEntries,
      open: (listOpen && !output) || soleOpen,
      // One that asks the person is counted there, not as working too.
      working: agentEntries.filter(
        (entry) => entry.state === "running" && !entry.attention && !notices.some((notice) => notice.entry?.id === entry.id),
      ).length,
      any: agentEntries.length + conversations.length > 0,
      onOpenNotice: (notice) => (notice.entry ? openEntry(notice.entry) : openAgent(notice.sessionId)),
      onDecide: (notice, allow) => {
        if (notice.access) return void answerAccess(notice.access, allow);
        const child = sessions.find((row) => row.id === notice.sessionId);
        if (child && notice.approval) respond(child, notice.approval.requestId, allow ? "allow" : "deny");
      },
      onToggleList: () => {
        if ((listOpen && !output) || soleOpen) closePanel();
        else if (sole) openEntry(sole);
        else showList();
      },
    }),
    [agentEntries, closePanel, conversations.length, listOpen, notices, openAgent, openEntry, output, sessions, showList, sole, soleOpen],
  );

  const queue = useMemo<QueueScope>(
    () => ({
      items: waiting,
      onDispose: (letterId) => void mailboxDispose({ sessionId: session.id, letterId }).catch(() => {}),
      held: { uploads: heldUploads, onCancel: cancelHeld },
    }),
    [cancelHeld, heldUploads, session.id, waiting],
  );

  const approve = useCallback(
    (requestId: number, decision: ApprovalDecision) => respond(session, requestId, decision),
    [session],
  );
  const reply = useCallback(
    (requestId: number, answers: Answers | null) => answer(session, requestId, answers),
    [session],
  );

  const threadBody =
    letters.thread && (
      <Thread
        key={`${letters.thread.a.id}|${letters.thread.b.id}|${letters.thread.focus ?? ""}`}
        thread={letters.thread}
        sessionId={session.id}
        sessions={sessions}
        active={active}
        inChat={letters.inChat}
        onClose={letters.closeThread}
        onShowInChat={(letterId) => {
          letters.closeThread();
          showLetter(pane.current, letterId);
        }}
      />
    );
  // A pair's conversation opens in the right panel, as an agent does; inside a thread, over it.
  const thread = embedded && threadBody && host ? createPortal(threadBody, host) : null;
  const live = panel.board?.live ?? false;

  // What the opened entry is made of: a board command, a Crew subagent's session.
  const openedCommand = shown?.source.type === "command" ? commands.find((command) => command.id === shown.source.id) : undefined;
  const openedChild = shown?.source.type === "session" ? sessions.find((row) => row.id === shown.source.id) : undefined;
  useMarkSeen(sessions, openedChild?.id ?? null);
  // A Claude subagent's steps live in the call that started it.
  const openedCalls = useMemo(() => (shown?.source.type === "command" ? callsOfEntry(held, shown) : []), [held, shown]);
  const path = useMemo<readonly Crumb[]>(
    () => [
      ...(trail ?? []),
      { id: session.id, name: session.name, provider: session.provider, bot: session.kind === "bot", back: () => setOutput(null) },
    ],
    [trail, session.id, session.name, session.provider, session.kind],
  );
  // A shell's output still takes the whole pane; an agent and a conversation open beside the chat.
  const shellOpen = shown?.kind === "shell";
  const threadOpen = embedded ? Boolean(shown) || Boolean(letters.thread) : shellOpen;
  const panelOpen = !embedded && (listOpen || (Boolean(shown) && !shellOpen) || Boolean(letters.thread));

  // ⌘F finds in the chat you see: under a thread, the thread's own chat has it.
  const [finding, setFinding] = useState<number | null>(null);
  const openFind = useCallback(() => setFinding((token) => (token ?? 0) + 1), []);
  const closeFind = useCallback(() => {
    setFinding(null);
    field.current?.focus();
  }, []);
  useShortcuts(active && !threadOpen && held.length > 0 ? { find: openFind } : {});
  const agentBody =
    shown &&
    !letters.thread && (
      <AgentView
        key={shown.id}
        entry={shown}
        crumbs={path}
        {...(openedChild ? { startedBy: openedChild.launchedByName ?? openedChild.parentName ?? "a session", worktree: openedChild.worktree } : {})}
        blocks={openedCalls}
        {...(openedCommand ? { command: openedCommand } : {})}
        sessionId={session.id}
        live={live}
        error={panel.failed[shown.id]}
        active={active}
        onStop={() => panel.stop(shown)}
        onClose={embedded || shellOpen ? () => setOutput(null) : closePanel}
        {...(shellOpen ? {} : { onBack: embedded ? () => setOutput(null) : showList })}
        {...(openedChild
          ? {
              chat: (
                <TurnChat
                  session={openedChild}
                  sessions={sessions}
                  cwd={cwd}
                  active={active}
                  trail={path}
                  readOnly={!shown.writable}
                  {...(output?.focus ? { focusLetter: output.focus } : {})}
                />
              ),
            }
          : {})}
      />
    );
  const agentView = agentBody && host && (embedded || shellOpen) ? createPortal(agentBody, host) : null;

  // The list and whoever is open over it. Mounted from the first time it opens: a thread keeps its draft and its scroll.
  const [everOpen, setEverOpen] = useState(false);
  if (panelOpen && !everOpen) setEverOpen(true);
  const side = !embedded && everOpen && (
    <SidePanel open={panelOpen} active={active} onHost={setPanelEl}>
      <AgentList
        entries={agentEntries}
        conversations={conversations}
        sessions={sessions}
        failed={panel.failed}
        onOpen={(entry) => openEntry(entry)}
        onOpenConversation={openThread}
        onStop={panel.stop}
        onClose={closePanel}
      />
      <PaneContext value={panelEl}>{!shellOpen && agentBody}</PaneContext>
      {threadBody}
    </SidePanel>
  );

  // Esc closes the list; an agent and a conversation answer it themselves.
  const listOnly = panelOpen && !shown && !letters.thread;
  useEffect(() => {
    if (!active || !listOnly) return;
    const key = (event: KeyboardEvent) => {
      // A menu open over the list takes its own Esc.
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('[role="menu"]')) closePanel();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [active, closePanel, listOnly]);

  return (
    <div
      ref={bindPane}
      data-file-drop={over || undefined}
      className={`relative flex flex-col bg-canvas ${embedded ? "min-h-0 flex-1" : "h-full"}`}
    >
      <PaneContext value={host}>
        <ChatContext value={chatActions}>
        <LetterContext value={letterScope}>
          <BackgroundContext value={backgroundScope}>
            <WorkContext value={panel.all}>
            {/* Under a thread the chat stays mounted, hidden and inert: its scroll, draft and open sheet come back as they were. */}
            <div inert={threadOpen} className={`flex min-h-0 flex-1 flex-col ${threadOpen || settling ? "invisible" : ""}`}>
            <DefaultChatSurface
              session={session}
              blocks={shownBlocks}
              working={working}
              ready={ready}
              active={active}
              more={more}
              loadingEarlier={loadingEarlier}
              onLoadEarlier={loadEarlier}
              focusId={focusId}
              waitingCards={waitingCards}
              draft={draft}
              files={files}
              picked={picked}
              onPickPath={pick}
              over={over}
              field={field}
              onDraft={setDraft}
              onSend={submit}
              sent={sent}
              onStop={() => void stop(session)}
              work={work}
              whileWorking={whileWorking}
              queue={queue}
              onAttach={() => void attach()}
              onPasteFiles={uploadFiles}
              onRemoveFile={(path) => setFiles((prev) => prev.filter((file) => file.path !== path))}
              uploads={uploads}
              onDismissUpload={dismissUpload}
              onApprove={approve}
              onAnswer={reply}
              onPick={pickChoice}
              onOptions={changeOptions}
              switchProvider={fresh || botSwitch}
              {...(embedded ? { inThread: true, agents: { ...agentsLine, any: false } } : { agents: agentsLine })}
              readOnly={readOnly}
              finding={finding}
              onCloseFind={closeFind}
            />
            </div>
            {agentView}
            {thread}
            {side}
            </WorkContext>
          </BackgroundContext>
        </LetterContext>
        </ChatContext>
      </PaneContext>
    </div>
  );
}
