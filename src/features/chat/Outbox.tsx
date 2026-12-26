import type { ReactNode } from "react";
import { Button } from "../../kit/Button";
import { Icon } from "../../kit/Icon";
import { plainMentions } from "../../lib/crewRefs";
import type { ThreadLetter } from "../../lib/protocol";
import { hasLanded, sendAgain, useComposing, writeAgain } from "../../state/composer";
import { draftOf, useDrafts, type Attachment } from "../../state/drafts";
import { useChat } from "../../state/transcripts";
import { Picture } from "./composer/Attachments";
import { MyWords } from "./MyWords";

const NONE: ThreadLetter[] = [];

/** What the person said that the chat does not hold yet: on its way to crewd, or taken by a turn that has not read it. It is drawn as it will be. */
export function Outbox({ sessionId }: { sessionId: string }) {
  const out = useDrafts((state) => draftOf(state, sessionId).out);
  const letters = useComposing((state) => state.letters[sessionId]) ?? NONE;
  // By id, as one word: it is the same one while nothing lands.
  const landed = useChat(sessionId, (chat) =>
    [
      ...letters.filter(({ id }) => hasLanded(chat, { text: null, letterId: id, after: null })).map(({ id }) => id),
      ...out.filter((message) => !message.problem && hasLanded(chat, message)).map(({ nonce }) => nonce),
    ].join(" "),
  );
  // The room over the first of them is the one it will have as a row.
  const gap = useChat(sessionId, ({ rows, row, silent }) => (rows.length === 0 ? "none" : !silent && row.get(rows.at(-1)!)?.by === "me" ? "tight" : "far"));
  const steering = letters.filter(({ id, queue }) => queue === "steering" && !landed.includes(id));
  const going = out.filter(({ nonce, letterId }) => !landed.includes(nonce) && !letters.some(({ id }) => id === letterId));
  return (
    <>
      {steering.map(({ id, text }, at) => (
        <Mine key={id} gap={at ? "tight" : gap}>
          <Bubble text={plainMentions(text)} />
        </Mine>
      ))}
      {going.map((message, at) => (
        <Mine key={message.nonce} gap={at + steering.length ? "tight" : gap}>
          <Files sessionId={sessionId} files={message.files} />
          {message.text && <Bubble text={message.text} />}
          {message.problem && (
            <div role="alert" className="talk-way">
              <span className="min-w-0 text-right text-balance wrap-anywhere">Not sent. {message.problem}</span>
              <Button small look="quiet" onClick={() => writeAgain(sessionId, message.nonce)}>
                Edit
              </Button>
              <Button small look="quiet" className="-mr-2.5" onClick={() => sendAgain(sessionId, message)}>
                Try again
              </Button>
            </div>
          )}
        </Mine>
      ))}
    </>
  );
}

function Mine({ gap, children }: { gap: string; children: ReactNode }) {
  return (
    <div className="talk-row" data-by="me" data-gap={gap}>
      <div className="talk-bubbles">{children}</div>
    </div>
  );
}

function Files({ sessionId, files }: { sessionId: string; files: readonly Attachment[] }) {
  if (files.length === 0) return null;
  return (
    <div className="talk-files">
      {files.map((file) =>
        file.kind === "image" ? (
          <span key={file.id} title={file.name} className="block h-[88px] w-[132px] overflow-hidden rounded-r2 bg-box outline-1 -outline-offset-1 outline-[var(--imgline)] [&>img]:size-full [&>img]:object-cover">
            <Picture sessionId={sessionId} file={file} />
          </span>
        ) : (
          <span key={file.id} title={file.name} className="flex h-8 max-w-full items-center gap-2 rounded-r2 bg-card px-2.5 text-body text-t1 shadow-lift">
            <Icon name="file" size={15} className="text-t3" />
            <span className="truncate">{file.name}</span>
          </span>
        ),
      )}
    </div>
  );
}

function Bubble({ text }: { text: string }) {
  return (
    <div className="talk-bubble">
      <div className="talk-fill">
        <MyWords text={text} />
      </div>
    </div>
  );
}
