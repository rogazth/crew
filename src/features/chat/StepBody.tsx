import type { ReactNode } from "react";
import { Icon } from "../../kit/Icon";
import { Inked } from "../../kit/Inked";
import { Markdown } from "../../kit/Markdown";
import type { EditHunk } from "../../lib/protocol";
import { printed } from "../../lib/steps";
import { useBlock } from "../../state/transcripts";
import { FileLink } from "./FileLink";
import { Files } from "./Files";

/** What a step holds: the command and what it printed, the file and what is in it, what was found. A long one scrolls in its place. */
export function StepBody({ sessionId, blockId }: { sessionId: string; blockId: string }) {
  const block = useBlock(sessionId, blockId);
  if (!block) return null;
  const files = block.files?.length ? <Files sessionId={sessionId} blockId={blockId} files={block.files} /> : null;
  if (block.role !== "tool") return <Markdown text={block.text} growing={block.streaming === true} className="talk-thought" />;
  const detail = block.tool?.detail;
  const body = (() => {
    switch (detail?.kind) {
      case "command":
        return <Output head={detail.command.trim()} text={printed(detail.output)} />;
      case "file":
        return <Output head={<Path sessionId={sessionId} path={detail.path} line={detail.lineStart} />} text={detail.preview} />;
      case "edit":
        return <Output head={<Path sessionId={sessionId} path={detail.path} />}>{detail.hunks?.map((hunk, at) => <Hunk key={at} hunk={hunk} />)}</Output>;
      case "search":
      case "fetch":
        return <Output head={detail.kind === "search" ? detail.query : detail.url} text={detail.output} />;
      case "mcp":
        return <Output head={detail.input?.trim()} text={detail.output} />;
      case "output":
        return <Output text={detail.text} />;
      case "plan":
        return <Markdown text={detail.text} className="talk-thought" />;
      case "todo":
        return (
          <ul className="talk-todo">
            {detail.items.map((item, at) => (
              <li key={at} data-status={item.status}>
                <span className="grid w-[15px] flex-none place-items-center text-t3">{item.status === "completed" ? <Icon name="check" size={14} /> : <i />}</span>
                {item.text}
              </li>
            ))}
          </ul>
        );
      default:
        return null;
    }
  })();
  return (
    <>
      {body}
      {files}
    </>
  );
}

/** The file it was, to open beside. */
function Path({ sessionId, path, line }: { sessionId: string; path: string; line?: number | undefined }) {
  return (
    <FileLink sessionId={sessionId} file={{ path, ...(line !== undefined && { line }) }}>
      {path + (line !== undefined ? `:${line}` : "")}
    </FileLink>
  );
}

function Output({ head, text, children }: { head?: ReactNode; text?: string | undefined; children?: ReactNode }) {
  return (
    <div className="talk-output" tabIndex={0} role="group" aria-label="Output">
      {head && <pre className="text-t1">{head}</pre>}
      {text?.trim() && (
        <pre>
          <Inked text={text.replace(/^\n+|\s+$/g, "")} />
        </pre>
      )}
      {children}
    </div>
  );
}

/** What was there, stepped back, and what is there now. */
function Hunk({ hunk }: { hunk: EditHunk }) {
  const lines = (text: string, mark: string) => (text ? text.replace(/\n$/, "").split("\n").map((line) => `${mark} ${line}`).join("\n") : "");
  return (
    <pre>
      {hunk.before && <del>{`${lines(hunk.before, "\u2212")}\n`}</del>}
      <ins>{lines(hunk.after, "+")}</ins>
    </pre>
  );
}
