import { FileName } from "../../kit/FileName";
import { plainMentions } from "../../lib/crewRefs";
import { refOfCode } from "../../lib/fileRefs";

const CODE = /`([^`\n]+)`/;

/** What the person wrote, with its lines as they are. Only code between ticks is drawn as such, and a mention as its name: any other mark is what they typed. */
export function MyWords({ text }: { text: string }) {
  return (
    <p className="whitespace-pre-wrap">
      {plainMentions(text).split(CODE).map((words, at) =>
        at % 2 ? (
          <FileName key={at} of={refOfCode(words)}>
            <code className="rounded-r1 bg-box px-[5px] py-px font-mono text-[0.88em] leading-none">{words}</code>
          </FileName>
        ) : (
          words
        ),
      )}
    </p>
  );
}
