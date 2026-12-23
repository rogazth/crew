import type { PromptHandle } from "./PromptEditor";
import type { Upload } from "../../hooks/useUploads";
import type { ReactNode, RefObject } from "react";
import type { Answers, ApprovalDecision, AttachedFile, Block } from "../../lib/blocks";
import type { EnvLink } from "../../lib/client/registry";
import type { AgentChoice } from "../../lib/providers";
import type { Session } from "../../lib/types";
import type { AgentsLine } from "./ComposerParts";
import type { PanelScope } from "./Panel";
import type { QueueScope } from "./Queue";

/** The contract the chat surface renders; TurnChat owns the state behind it. */
export type ChatSurfaceProps = {
  session: Session;
  blocks: Block[];
  working: boolean;
  ready: boolean;
  /** False while the tab sits behind another one. */
  active: boolean;
  /** The chat holds a window; older blocks are a click away. */
  more: boolean;
  loadingEarlier: boolean;
  onLoadEarlier: () => void;
  /** The last block a search hit sent the reader to. */
  focusId: string | null;
  draft: string;
  files: AttachedFile[];
  /** Paths picked from the `@` menu for this draft, as its text names them, and one more of them. */
  picked?: readonly string[];
  onPickPath?: (path: string) => void;
  over: boolean;
  field: RefObject<PromptHandle | null>;
  onDraft: (draft: string) => void;
  /** `mode` is how a message written while a turn runs goes: absent when no turn runs. */
  onSend: (mode?: "steer" | "queue") => void;
  /** Counts the messages the user has sent: each one takes the transcript back to its foot. */
  sent?: number;
  onStop: () => void;
  onAttach: () => void;
  onPasteFiles: (files: File[]) => void;
  onRemoveFile: (path: string) => void;
  /** Files still on their way to a remote machine, and the one the user gave up on. */
  uploads: Upload[];
  onDismissUpload: (id: number) => void;
  onApprove: (requestId: number, decision: ApprovalDecision) => void;
  onAnswer: (requestId: number, answers: Answers | null) => void;
  /** Sends one of the choices a bot offered, as the user's message. Resolves false when it did not go. */
  onPick?: (label: string) => Promise<boolean>;
  /** What Enter does with a message while a turn runs; absent, it waits for the turn to end. */
  whileWorking?: "steer" | "queue";
  /** The user's messages still in the box: what their bubbles at the transcript's foot offer. */
  queue?: QueueScope;
  /** The session's background work, in the composer's status line. */
  work?: PanelScope;
  /** Nothing to show yet, and no intro either: the conversation is still being read. */
  loading?: boolean;
  /** The session's machine, while it is off: why nothing can be written, where the composer goes. */
  off?: EnvLink | null;
  /** The machine the workspace was taken off, for a chat of when it was on it: it is only read. */
  takenOff?: { envId: string; name: string } | null;
  /** The composer's model, effort and access chips changed. Absent: no chips. */
  onOptions?: (next: AgentChoice) => void;
  /** The model chip offers other providers: a session nobody has talked to yet. */
  switchProvider?: boolean;
  /** In a thread, the chat of an agent the user may write to: Esc goes back instead of stopping its turn. */
  inThread?: boolean;
  /** The chat's agents, around the composer. */
  agents?: AgentsLine;
  /** No composer: the thread says why in its own footer. */
  readOnly?: boolean;
  /** Drawn over the transcript and the composer: a pair's thread, a background entry. */
  overlay?: ReactNode;
  /** ⌘F's find bar is open, and each press bumps this. Absent or null: closed. */
  finding?: number | null;
  onCloseFind?: () => void;
  /** Cards still waiting on the user that sit before the page held: drawn at the foot with the rest. */
  waitingCards?: Block[];
};
