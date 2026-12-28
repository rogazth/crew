import { Fragment, type ReactNode } from "react";
import { Button } from "../../kit/Button";
import { IconButton } from "../../kit/IconButton";
import { SentFile } from "../../kit/SentFile";
import { withLinks } from "../../lib/composing";
import { fileOf } from "../../lib/paths";
import type { ThreadLetter } from "../../lib/protocol";
import { hasLanded, namedIn, sendAgain, takeBack, useComposing, writeAgain } from "../../state/composer";
import { draftOf, useDrafts, type Attachment, type Outgoing } from "../../state/drafts";
import { useChoice } from "../../state/models";
import { useChat } from "../../state/transcripts";
import { Picture } from "./composer/Attachments";
import { Files as SaidFiles } from "./Files";
import { MyWords } from "./MyWords";

const NONE: ThreadLetter[] = [];
/** The providers that take no message into a turn that is running: theirs wait for its end. */
const WAITS = new Set(["grok"]);

/**
 * What the person said that the agent has not read. It is where it will be once it has, as large as it will be, and only its outline: what goes
 * into the running turn over the line that says it works (`children`), as it lands there, and under it what waits for the turn to end.
 */
export function Outbox({ sessionId, children }: { sessionId: string; children: ReactNode }) {
  const out = useDrafts((state) => draftOf(state, sessionId).out);
  const letters = useComposing((state) => state.letters[sessionId]) ?? NONE;
  const { provider } = useChoice(sessionId);
  // By id, as one word: it is the same one while nothing lands.
  const landed = useChat(sessionId, (chat) =>
    [
      ...letters.filter(({ id }) => hasLanded(chat, { text: null, letterId: id, after: null })).map(({ id }) => id),
      ...out.filter((message) => !message.problem && hasLanded(chat, message)).map(({ nonce }) => nonce),
    ].join(" "),
  );
  // The room over the first of them is the one it will have as a row.
  const gap = useChat(sessionId, ({ rows, row }) => (rows.length === 0 ? "none" : row.get(rows.at(-1)!)?.by === "me" ? "tight" : "far"));
  const held = letters.filter(({ id }) => !landed.includes(id));
  const steering = held.filter(({ queue }) => queue === "steering");
  const waiting = held.filter(({ queue }) => queue !== "steering");
  const going = out.filter(({ nonce, letterId }) => !landed.includes(nonce) && !letters.some(({ id }) => id === letterId));
  const willWait = ({ during, waits }: Outgoing) => waits === true || (during === true && WAITS.has(provider));
  const lettersOf = (some: ThreadLetter[]): One[] =>
    some.map((letter) => ({
      key: letter.id,
      unread: true,
      stands: "queued",
      body: <Letter sessionId={sessionId} letter={letter} />,
    }));
  const sentOf = (some: Outgoing[]): One[] =>
    some.map((message) => ({
      key: message.nonce,
      unread: message.during === true || message.problem !== null,
      stands: message.problem ? "failed" : message.taken ? null : "sending",
      body: <Sent sessionId={sessionId} message={message} />,
    }));
  return (
    <>
      <Together gap={gap} all={[...lettersOf(steering), ...sentOf(going.filter((message) => !willWait(message)))]} />
      {children}
      <Together gap="far" all={[...lettersOf(waiting), ...sentOf(going.filter(willWait))]} />
    </>
  );
}

type One = { key: string; unread: boolean; stands: "queued" | "sending" | "failed" | null; body: ReactNode };

/** Those that go one after another. How they stand is said once, under the last, in room there already is: nothing moves as it comes and goes. */
function Together({ gap, all }: { gap: string; all: One[] }) {
  // One that failed says so itself, and the word of those before it is over it.
  const runs: One[][] = [[]];
  for (const one of all) {
    if (one.stands === "failed") runs.push([one], []);
    else runs.at(-1)!.push(one);
  }
  return runs
    .filter((run) => run.length > 0)
    .map((run, at, { [at - 1]: before }) => {
      const wordOver = before?.some(({ stands }) => stands === "queued" || stands === "sending");
      const queued = run.some(({ stands }) => stands === "queued");
      return (
        <Fragment key={at}>
          {run.map(({ key, unread, body }, nth) => (
            <div key={key} role="group" aria-label={unread ? "Not read yet" : undefined} className="talk-row" data-by="me" data-gap={nth ? "tight" : !at ? gap : wordOver ? "far" : "tight"} data-out data-unread={unread || undefined}>
              <div className="talk-bubbles">{body}</div>
            </div>
          ))}
          {(queued || run.some(({ stands }) => stands === "sending")) && (
            <p className="talk-stands" data-late={!queued || undefined}>
              {queued ? "Queued" : "Sending"}
            </p>
          )}
        </Fragment>
      );
    });
}

/** One that crewd has. While it waits for the answer to end it can be taken back; what goes into the running turn is the turn's already. */
function Letter({ sessionId, letter: { id, text, queue, files = [] } }: { sessionId: string; letter: ThreadLetter }) {
  const sent = files.length > 0 && <SaidFiles sessionId={sessionId} blockId={id} files={files.map((path) => ({ name: fileOf(path), path }))} />;
  const remove = queue !== "steering" && (
    <div className="talk-actions">
      <IconButton icon="x" label="Remove" onClick={() => void takeBack(sessionId, id)} />
    </div>
  );
  if (!text.trim())
    return (
      <div className="talk-bubble">
        {sent}
        {remove}
      </div>
    );
  return (
    <>
      {sent}
      <Bubble text={text.trim()}>{remove}</Bubble>
    </>
  );
}

/** One on its way to crewd. */
function Sent({ sessionId, message }: { sessionId: string; message: Outgoing }) {
  const { problem } = message;
  return (
    <>
      <Files sessionId={sessionId} files={message.files} />
      {message.text && <Bubble text={withLinks(message.text, namedIn(sessionId), message.named)} />}
      {problem && (
        <div role="alert" className="talk-way">
          <span className="min-w-0 text-right text-balance wrap-anywhere">Not sent. {problem}</span>
          <Button small look="quiet" onClick={() => writeAgain(sessionId, message.nonce)}>
            Edit
          </Button>
          <Button small look="quiet" className="-mr-2.5" onClick={() => sendAgain(sessionId, message)}>
            Try again
          </Button>
        </div>
      )}
    </>
  );
}

/** As they will be once they are in the chat (Files.tsx). */
function Files({ sessionId, files }: { sessionId: string; files: readonly Attachment[] }) {
  const pictures = files.filter((file) => file.kind === "image");
  const others = files.filter((file) => file.kind !== "image");
  return (
    <>
      {pictures.length > 0 && (
        <div className="talk-files">
          {pictures.map((file) => (
            <span key={file.id} title={file.name} className="block h-[88px] w-[132px] overflow-hidden rounded-r2 bg-box outline-1 -outline-offset-1 outline-[var(--imgline)] [&>img]:size-full [&>img]:object-cover">
              <Picture sessionId={sessionId} file={file} />
            </span>
          ))}
        </div>
      )}
      {others.length > 0 && (
        <div className="talk-files">
          {others.map((file) => (
            <SentFile key={file.id} name={file.name} size={file.size} {...(file.problem && { look: "failed", says: file.problem })} />
          ))}
        </div>
      )}
    </>
  );
}

function Bubble({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="talk-bubble">
      <div className="talk-fill">
        <MyWords text={text} />
      </div>
      {children}
    </div>
  );
}
