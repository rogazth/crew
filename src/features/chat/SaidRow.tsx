import type { ReactNode } from "react";
import { Markdown } from "../../kit/Markdown";
import { MarkdownFiles } from "../../kit/markdownFiles";
import { MarkdownNames } from "../../kit/markdownNames";
import { MarkdownPictures, type WrittenPicture } from "../../kit/markdownPictures";
import { bubblesOf } from "../../lib/bubbles";
import type { FileRef } from "../../lib/fileRefs";
import { useBlock } from "../../state/transcripts";
import { FileLink } from "./FileLink";
import { Files } from "./Files";
import { MessageActions } from "./MessageActions";
import { MyWords } from "./MyWords";
import { Offer } from "./Offer";
import { Someone } from "./Someone";
import { WrittenPictures } from "./WrittenPictures";

const someone = (id: string, name: string) => <Someone id={id} name={name} />;

/** Something that was said. A person's is a bubble on the right; a session's is words on the sheet; a bot's, bubbles on the left. */
export function SaidRow({ sessionId, blockId, mine, bot }: { sessionId: string; blockId: string; mine: boolean; bot: boolean }) {
  const block = useBlock(sessionId, blockId);
  if (!block) return null;
  // A call that put files in front of the person says nothing but them.
  const text = block.role === "tool" ? "" : block.text;
  const growing = block.streaming === true && !mine;
  const files = block.files?.length ? <Files sessionId={sessionId} blockId={blockId} files={block.files} /> : null;

  const { at } = block;
  const pictures = (written: WrittenPicture[]) => <WrittenPictures sessionId={sessionId} blockId={blockId} at={at} pictures={written} />;

  const fileIn = (file: FileRef, words: ReactNode) => (
    <FileLink sessionId={sessionId} file={file}>
      {words}
    </FileLink>
  );

  if (mine || bot) {
    const bubbles = mine ? (text.trim() ? [text.trim()] : []) : bubblesOf(text, growing);
    return (
      <MarkdownFiles value={fileIn}>
        <MarkdownPictures value={pictures}>
          <MarkdownNames value={someone}>
            <div className="talk-bubbles">
              {mine && files}
              {bubbles.map((words, at) => (
                <div key={at} className="talk-bubble">
                  <div className="talk-fill">{mine ? <MyWords text={words} /> : <Markdown text={words} growing={growing && at === bubbles.length - 1} />}</div>
                  {!growing && <MessageActions text={words} at={block.at} />}
                </div>
              ))}
              {!mine && files}
              {!mine && block.choices && <Offer sessionId={sessionId} blockId={blockId} choices={block.choices} />}
            </div>
          </MarkdownNames>
        </MarkdownPictures>
      </MarkdownFiles>
    );
  }
  return (
    <MarkdownFiles value={fileIn}>
      <MarkdownPictures value={pictures}>
        <MarkdownNames value={someone}>
          <div className="talk-text">
            {text.trim() && <Markdown text={text} growing={growing} />}
            {files}
            {text.trim() && !growing && <MessageActions text={text} at={block.at} />}
          </div>
        </MarkdownNames>
      </MarkdownPictures>
    </MarkdownFiles>
  );
}
