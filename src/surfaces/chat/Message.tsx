import { Button } from "../../chrome/kit";
import { GitBranchIcon, ImagesIcon, InfoIcon, KeyRoundIcon, LoaderCircleIcon } from "lucide-react";
import { ProviderIcon } from "../../chrome/ProviderIcon";
import { BotAvatar } from "../../chrome/BotAvatar";
import { lazy, memo, Suspense, useState, type ReactNode } from "react";
import { FileRef } from "../../chrome/FileRef";
import type { BotRef, Block } from "../../lib/blocks";
import { agentRuns, splitAgentNote, type AgentRef } from "../../lib/agentMentions";
import { looksLikePath, splitMentions } from "../../lib/mentions";
import { attachedFrom, imageMime } from "../../lib/attachments";
import { AttachmentStrip, Lightbox } from "./Attachments";
import { isAuthFailure, loginArgv } from "../../lib/auth";
import { chatLogin, signsInHere } from "../../lib/agentAccounts";
import { useSignIn, waitingHint } from "../../hooks/useSignIn";
import { LoginCode, PasteCodeDialog } from "../settings/LoginParts";
import { LOCAL, envOfSession } from "../../lib/client/registry";
import { providerLabel } from "../../lib/providers";
import { Beat } from "./Beat";
import { useChatActions, useChatSession, type ChatSession } from "./context";
import { CopyButton } from "./CopyButton";
import { clock } from "../../lib/time";
import { NoteBeat } from "./Orchestration";
import { noteBeatOf } from "../../lib/orchestrationEvents";
import { groupRuns, isHeadingOnly, joinBubbles } from "../../lib/markdownRuns";

/** streamdown and its parsers are half a megabyte; the window opens without them. */
const Markdown = lazy(() => import("./Markdown").then((m) => ({ default: m.Markdown })));

/**
 * What the user said sits on the right, in grey; a bot answers on the left in
 * grey bubbles of its own, and a session's agent writes flush on the canvas.
 * Attachments are their own row under the bubble: a picture inside it
 * would set the bubble's width, not the words.
 *
 * A turn a bot sent is still `role=user`, but it is not you: it reads
 * as an event in the run, like the row the sender sees for having written it,
 * so the bubbles stay the conversation you are actually in.
 */
export const UserMessage = memo(function UserMessage({ block }: { block: Block }) {
  if (block.fromBot) return <Letter block={block} from={block.fromBot} />;
  // One still queued is drawn with the rest of the queue, under one label (`QueuedGroup`).
  // The note naming the agents it mentions is for the agent; the bubble shows what you wrote.
  const { body, agents } = splitAgentNote(block.text ?? "");
  return (
    <div className="flex flex-col items-end gap-1.5">
      {body ? (
        <div className="crew-md-row is-user">
          <div className="crew-bubble" data-bubble>
            <p className="whitespace-pre-wrap">
              <MentionText text={body} agents={agents} />
            </p>
          </div>
          <MessageActions text={body} at={block.at} side="end" className="crew-copy-aside" />
        </div>
      ) : null}
      {block.files && block.files.length > 0 ? (
        <div className="flex justify-end">
          <AttachmentStrip tiles files={block.files} />
        </div>
      ) : null}
    </div>
  );
});

/**
 * A letter with no thread behind it: an old one, or one sent from the command
 * line. A beat like the rest, its words in a dialog.
 */
function Letter({ block, from }: { block: Block; from: BotRef }) {
  const you = from.kind === "user";
  return (
    <Beat
      id={block.id}
      first={you ? "you" : { id: from.id, name: from.name, bot: from.kind === undefined }}
      verb={you ? "sent this from the command line" : "wrote to you"}
      peek={{
        title: you ? "From the command line" : `Message from ${from.name}`,
        text: block.text,
        ...(block.files?.length ? { extra: <AttachmentStrip files={block.files} /> } : {}),
      }}
    />
  );
}

/**
 * `@name` runs of the agents and worktrees the message's note names become pills that open that session
 * or that folder (`#name` too, as messages from before wrote them). `@path` runs that read as paths become
 * pills that open the file, an image in the viewer. The rest is the text as typed.
 */
function MentionText({ text, agents }: { text: string; agents: AgentRef[] }) {
  const { openPath, openFolder, resolvePath, openSession, files } = useChatActions();
  const [image, setImage] = useState<string | null>(null);
  const open = (path: string) => {
    if (path.endsWith("/")) return openFolder(path);
    if (imageMime(path)) return setImage(resolvePath(path) ?? path);
    openPath(path);
  };
  const paths = { has: (token: string) => looksLikePath(token, files) };
  const parts: ReactNode[] = [];
  const plain = (from: number, to: number) => {
    for (const [index, segment] of splitMentions(text.slice(from, to), paths).entries())
      parts.push(
        segment.kind === "mention" ? (
          <FileRef key={`${from}:${index}`} path={segment.path} onOpen={open} />
        ) : (
          <span key={`${from}:${index}`}>{segment.text}</span>
        ),
      );
  };
  let at = 0;
  for (const run of agentRuns(text, agents, "@#")) {
    if (run.from > at) plain(at, run.from);
    const { agent } = run;
    parts.push(
      <button
        key={run.from}
        type="button"
        onClick={() => (agent.kind === "worktree" ? openFolder(agent.id) : openSession(agent.id))}
        title={`${agent.kind} ${agent.id}`}
        className="crew-file-ref"
        data-agent-ref={agent.id}
      >
        {agent.kind === "worktree" ? (
          <GitBranchIcon className="size-3 self-center" aria-hidden />
        ) : agent.kind === "bot" ? (
          <BotAvatar seed={agent.id} bare className="size-3.5 self-center" />
        ) : (
          <ProviderIcon provider={agent.provider} className="size-3 self-center" />
        )}
        <span className="crew-file-ref-name">{agent.name}</span>
      </button>,
    );
    at = run.to;
  }
  if (at < text.length) plain(at, text.length);
  return (
    <>
      {parts}
      {image && <Lightbox images={[attachedFrom(image)]} index={0} onIndex={() => {}} onClose={() => setImage(null)} />}
    </>
  );
}

export const AssistantMessage = memo(function AssistantMessage({ block, bot = false }: { block: Block; bot?: boolean }) {
  return (
    <Suspense fallback={<Unparsed text={block.text} bot={bot} streaming={block.streaming === true} />}>
      <Markdown text={block.text} {...(block.streaming ? { streaming: true } : {})} {...(bot ? { bot: true } : {})} />
    </Suspense>
  );
});

/**
 * The reply as plain text while the Markdown renderer loads. A bot's is cut at the same
 * separators into the same bubbles, so nothing shows a `---` and the count never changes
 * when the renderer arrives.
 */
function Unparsed({ text, bot, streaming }: { text: string; bot: boolean; streaming: boolean }) {
  if (!bot) {
    return (
      <div className="crew-md">
        <div className="crew-md-prose whitespace-pre-wrap">{text}</div>
      </div>
    );
  }
  return (
    <div className="crew-md is-bot">
      {groupRuns(text, { bot, streaming }).map((run, index) => (
        // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- runs only grow at the end while streaming
        <div key={index} className="crew-md-row">
          <div className={run.kind === "wide" ? "crew-md-wide whitespace-pre-wrap" : `${isHeadingOnly(run.text) ? "crew-md-label" : "crew-md-prose"} whitespace-pre-wrap`}>
            {run.text}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Files the agent sent you (Claude Code's `SendUserFile`): its caption as a
 * quiet line, then the files. A reply's room, not a step's: it is what the
 * agent wanted you to see.
 */
export const SharedFiles = memo(function SharedFiles({ block }: { block: Block }) {
  return (
    <div className="flex flex-col items-start gap-1.5">
      <p className="flex items-start gap-2 text-[13px] leading-[19px] text-text-muted">
        <ImagesIcon className="mt-0.5 size-3.5 shrink-0 text-icon" />
        <span className="whitespace-pre-wrap">{block.tool?.title ?? block.text}</span>
      </p>
      {block.files && block.files.length > 0 ? <AttachmentStrip files={block.files} /> : null}
    </div>
  );
});

/** Something the session itself said: a quiet line with a mark, not a message. */
export const Note = memo(function Note({ block }: { block: Block }) {
  return (
    // The step's slot, so a note lines up with every other one-line row.
    <p className="flex items-start gap-2 text-[13px] leading-[19px] text-text-muted">
      <span className="crew-node">
        <InfoIcon className="size-3.5 text-icon" />
      </span>
      <span className="min-w-0">{block.text}</span>
    </p>
  );
});

/**
 * A turn that stopped because the CLI is signed out: the session waits on a
 * login, and a clean one has the turn go again by itself. A card, not a quiet
 * line, so it reads as the thing to do next. The CLI's own sentence stays on
 * the card, for the hover.
 *
 * The login runs on the chat's machine, for its account, and the card follows
 * it: waiting on the browser (a device code to enter there shows here), its
 * error, then signed in; the machine picks the chat up. The only dialog is the
 * code Claude's page may give to paste back. OpenCode's login asks which
 * service, so it runs in a terminal tab.
 */
export const AuthNote = memo(function AuthNote({ block, session }: { block: Block; session: ChatSession }) {
  const { openLogin } = useChatActions();
  const envId = envOfSession(session.id);
  const remote = envId !== LOCAL;
  const { provider } = session;
  const here = signsInHere(provider);
  const command = here ? null : loginArgv(provider, remote);
  const label = providerLabel(provider);
  const signIn = useSignIn(envId, chatLogin(session.id), provider, session.id);
  const { login, flow, start, cancel, openPage, unopened, waiting } = signIn;
  const [title, subtitle] = !login
    ? [`${label} is signed out`, "Sign in to continue."]
    : login.phase === "failed"
      ? ["Couldn’t sign in", login.error ?? "The sign-in did not finish."]
      : login.phase === "done"
        ? ["Signed in", "Continuing…"]
        : login.phase === "opening"
          ? ["Opening sign-in…", `${label} is signed out.`]
          : ["Finish signing in in your browser", waitingHint(signIn, "The chat continues once you’re done.")];
  return (
    <div className="crew-card" data-auth-card>
      <div className="flex items-center gap-2.5">
        <span
          className={`grid size-7 shrink-0 place-items-center rounded-lg ${login?.phase === "failed" ? "bg-danger/15 text-danger" : login?.phase === "done" ? "bg-success/15 text-success" : "bg-warning/15 text-warning"}`}
        >
          {waiting ? <LoaderCircleIcon className="size-4 animate-spin motion-reduce:animate-none" /> : <KeyRoundIcon className="size-4" />}
        </span>
        <div className="min-w-0 flex-1" title={block.text}>
          <p className="truncate font-medium">{title}</p>
          <p className="truncate text-[12px] leading-4 text-text-muted">{subtitle}</p>
        </div>
        {!login && (here || command) && (
          <Button
            variant="primary"
            className="h-7 shrink-0 px-2.5"
            onClick={() => (here ? start() : command && openLogin(session.id, provider, command))}
          >
            Sign in
          </Button>
        )}
        {login?.phase === "failed" && (
          <Button variant="primary" className="h-7 shrink-0 px-2.5" onClick={start}>
            Try again
          </Button>
        )}
        {waiting && (
          <div className="flex shrink-0 items-center gap-1">
            {flow && (
              <Button variant={unopened ? "primary" : "ghost"} className="h-7 px-2.5" onClick={openPage}>
                {unopened ? "Open" : "Reopen"}
              </Button>
            )}
            <Button variant="ghost" className="h-7 px-2.5" onClick={cancel}>
              Cancel
            </Button>
          </div>
        )}
      </div>
      {login?.phase === "waiting" && flow?.userCode && (
        <div className="pl-[38px]">
          <LoginCode code={flow.userCode} />
        </div>
      )}
      <PasteCodeDialog signIn={signIn} />
    </div>
  );
});

/** A system line. An auth failure asks for a login, until one has happened; anything else is the note it already was. */
export function SystemLine({ block, signedIn = false }: { block: Block; signedIn?: boolean }) {
  const session = useChatSession();
  if (session && isAuthFailure(block.text)) return signedIn ? null : <AuthNote block={block} session={session} />;
  // A note about what another agent did to this one reads as that step.
  const beat = noteBeatOf(block.text);
  return beat ? <NoteBeat beat={beat} /> : <Note block={block} />;
}

/** A day turning over: a hairline with the day on it, as chat apps mark one. The time of each message waits on its hover. */
export const DateBreak = memo(function DateBreak({ label }: { label: string }) {
  return (
    // Short rules that fade out toward the edges: the day marks the spot
    // without cutting the conversation in two.
    <p className="flex items-center justify-center gap-3 text-[11px] leading-4 font-medium text-text-muted">
      <span className="h-px w-20 bg-linear-to-l from-text-muted/30 to-transparent" />
      {label}
      <span className="h-px w-20 bg-linear-to-r from-text-muted/30 to-transparent" />
    </p>
  );
});

/**
 * Closes a turn: how long it took, when. Memoised because every footer above
 * the live turn would otherwise rebuild on each streamed token.
 */
export const TurnFooter = memo(function TurnFooter({ at, text }: { at?: number; text?: string }) {
  const bot = useChatSession()?.bot === true;
  if (at === undefined && !text) return null;
  // The reply's actions, as ChatGPT sets them under an answer: copy, then when it was said.
  // A bot's reply copies whole, its bubbles joined by a blank line, not by the separator.
  return <MessageActions text={(bot && text ? joinBubbles(text) : text)?.trim()} at={at} side="start" className="-ml-1" />;
});

/**
 * A message's copy button and the time it was said: the same pair beside your
 * bubble and under the agent's answer, read from the side the message sits on.
 */
function MessageActions({
  text,
  at,
  side,
  className,
}: {
  text?: string | undefined;
  at?: number | undefined;
  /** `end`: right of the chat, the time before the button; `start`: the button first. */
  side: "start" | "end";
  className?: string;
}) {
  const copy = text ? <CopyButton text={text} className="crew-copy" /> : null;
  const time = at !== undefined ? <span className="cursor-default text-[11.5px] leading-4 text-text-muted tabular-nums">{clock(at)}</span> : null;
  return (
    <span className={`flex items-center gap-2${className ? ` ${className}` : ""}`}>
      {side === "end" ? time : copy}
      {side === "end" ? copy : time}
    </span>
  );
}
