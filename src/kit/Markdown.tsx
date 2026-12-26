import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { refOfCode, refOfLink } from "../lib/fileRefs";
import { openLink } from "../lib/links";
import { fenceClosed, markdownReader, plain, uncommented, type Token, type Tokens } from "../lib/markdown";
import { isFileHref } from "../lib/pictures";
import { useCodeInk, type Reading } from "./codeInk";
import { CopyButton } from "./CopyButton";
import { FileName } from "./FileName";
import { MarkdownPictures } from "./markdownPictures";
import "./markdown.css";

/** Whether more is coming right now. */
const Writing = createContext(false);

/**
 * What an agent wrote, as it reads. Only the blocks that are still being written are read again as it grows, and nothing in it is HTML:
 * a tag is drawn as the letters it is. `growing`: more is coming.
 */
export function Markdown({ text, growing = false, className }: { text: string; growing?: boolean; className?: string }) {
  const [read] = useState(markdownReader);
  return (
    <div className={`md ${className ?? ""}`}>
      <Writing value={growing}>
        {read(text, growing).map((token, at) => (
          <Block key={at} token={token} growing={growing} />
        ))}
      </Writing>
    </div>
  );
}

/** One that was ever growing is drawn that way for good: its letters stay in place when it ends, and what is selected in them too. */
function Block({ token, growing }: { token: Token; growing: boolean }) {
  const [grew] = useState(growing);
  return draw(token, 0, grew);
}

function drawn(tokens: Token[] = [], grew: boolean): ReactNode[] {
  const nodes: ReactNode[] = [];
  for (let at = 0; at < tokens.length; at += 1) {
    const end = picturesTo(tokens, at);
    if (end === at) nodes.push(draw(tokens[at]!, at, grew));
    else nodes.push(<Pictures key={at} tokens={tokens.slice(at, end)} grew={grew} />);
    at = Math.max(at, end - 1);
  }
  return nodes;
}
const words = (text: string, key: number, grew: boolean) => (grew ? <Growing key={key} text={text} /> : text);

/** An open comment in a line reads as letters until it ends: while it is written it is held back, so it does not flash. */
function Line({ text, grew }: { text: string; grew: boolean }) {
  const open = useContext(Writing) ? text.indexOf("<!--") : -1;
  return words(open < 0 ? text : text.slice(0, open), 0, grew);
}

function draw(token: Token, key: number, grew: boolean): ReactNode {
  const inside = () => drawn((token as Tokens.Generic).tokens, grew);
  switch (token.type) {
    case "heading": {
      const Tag = `h${Math.min(6, (token as Tokens.Heading).depth + 1)}` as "h2";
      return <Tag key={key}>{inside()}</Tag>;
    }
    case "paragraph":
      return <p key={key}>{inside()}</p>;
    case "blockquote":
      return <blockquote key={key}>{inside()}</blockquote>;
    case "list":
      return <List key={key} list={token as Tokens.List} grew={grew} />;
    case "code":
      return <Code key={key} code={token as Tokens.Code} grew={grew} />;
    case "table":
      return <Table key={key} table={token as Tokens.Table} grew={grew} />;
    case "hr":
      return <hr key={key} />;
    case "strong":
      return <strong key={key}>{inside()}</strong>;
    case "em":
      return <em key={key}>{inside()}</em>;
    case "del":
      return <del key={key}>{inside()}</del>;
    case "codespan":
      return (
        <FileName key={key} of={refOfCode(token.text as string)}>
          <code>{words(token.text as string, key, grew)}</code>
        </FileName>
      );
    case "br":
      return <br key={key} />;
    case "link":
      return (
        <Link key={key} href={(token as Tokens.Link).href}>
          {inside()}
        </Link>
      );
    case "image":
      return (
        <Link key={key} href={(token as Tokens.Image).href}>
          {plain(token.text as string) || "Image"}
        </Link>
      );
    case "text":
      return (token as Tokens.Text).tokens ? inside() : <Line key={key} text={plain(token.text as string)} grew={grew} />;
    case "escape":
      return token.text as string;
    case "html":
      return /^<br\s*\/?>$/i.test(token.raw.trim()) ? <br key={key} /> : <Html key={key} token={token as Tokens.HTML} grew={grew} />;
    default:
      // Space, a link's address, a task's box: drawn by what they are in, or not at all.
      return null;
  }
}

/** Its letters, but for comments. One that never ends is letters too, once no more is coming. */
function Html({ token: { raw, block }, grew }: { token: Tokens.HTML; grew: boolean }) {
  const writing = useContext(Writing);
  const [read] = useState(markdownReader);
  const rest = uncommented(raw);
  if (rest !== raw) {
    if (!rest.trim()) return null;
    // What is left of a block of it reads as Markdown.
    return block ? drawn(read(rest, writing), grew) : words(rest, 0, grew);
  }
  const open = raw.indexOf("<!--");
  if (open < 0) return words(raw, 0, grew);
  if (writing) return words(raw.slice(0, open), 0, grew);
  return block ? <p className="md-raw">{words(raw.trimEnd(), 0, grew)}</p> : words(raw, 0, grew);
}

const isPicture = (token: Token | undefined) => token?.type === "image" && isFileHref(plain((token as Tokens.Image).href));
const isRoom = (token: Token | undefined) => token?.type === "br" || (token?.type === "text" && token.raw.trim() === "");

/** Where the pictures that start there end: several, when only room parts them. `from` when none does. */
function picturesTo(tokens: readonly Token[], from: number): number {
  let end = from;
  for (let at = from; isPicture(tokens[at]); ) {
    end = at += 1;
    while (isRoom(tokens[at])) at += 1;
  }
  return end;
}

/** Pictures that are files, by who knows whose they are. */
function Pictures({ tokens, grew }: { tokens: Token[]; grew: boolean }) {
  const show = useContext(MarkdownPictures);
  if (!show) return tokens.map((token, at) => draw(token, at, grew));
  return show(tokens.filter(isPicture).map((token) => ({ href: plain((token as Tokens.Image).href), words: plain((token as Tokens.Image).text) })));
}

function List({ list, grew }: { list: Tokens.List; grew: boolean }) {
  const Tag = list.ordered ? "ol" : "ul";
  return (
    <Tag {...(list.ordered && list.start !== 1 ? { start: Number(list.start) } : {})}>
      {list.items.map((item, at) => (
        <li key={at} data-task={item.task ? (item.checked ? "done" : "open") : undefined}>
          {item.task && <input type="checkbox" checked={Boolean(item.checked)} disabled aria-label={item.checked ? "Done" : "Not done"} />}
          {drawn(item.tokens, grew)}
        </li>
      ))}
    </Tag>
  );
}

function Table({ table, grew }: { table: Tokens.Table; grew: boolean }) {
  const cell = (Tag: "th" | "td", { tokens, align }: Tokens.TableCell, at: number) => (
    <Tag key={at} style={align ? { textAlign: align } : undefined}>
      {drawn(tokens, grew)}
    </Tag>
  );
  return (
    <div className="md-table" tabIndex={0} role="group" aria-label="Table">
      <table>
        <thead>
          <tr>{table.header.map((one, at) => cell("th", one, at))}</tr>
        </thead>
        <tbody>
          {table.rows.map((row, at) => (
            <tr key={at}>{row.map((one, column) => cell("td", one, column))}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Its colours come after its words. A fence says its language first: "ts title=a.ts". */
function Code({ code: { text, lang, raw }, grew }: { code: Tokens.Code; grew: boolean }) {
  const [block, read] = useCodeInk(text, /^[^\s{:,]*/.exec(lang ?? "")![0], grew && !fenceClosed(raw));
  return (
    <div ref={block} className="md-code">
      <pre tabIndex={0}>
        <code>
          {read ? (
            <>
              <Colours parts={read.parts} />
              {text.slice(read.of.length)}
            </>
          ) : (
            words(text, 0, grew)
          )}
        </code>
      </pre>
      <CopyButton text={text} label="Copy code" className="md-copy" />
    </div>
  );
}

function Colours({ parts }: { parts: Reading["parts"] }) {
  return parts.map((part, at) =>
    part.className ? (
      <span key={at} className={part.className}>
        {part.text}
      </span>
    ) : (
      part.text
    ),
  );
}

/** Opens beside, or out with ⌘ (lib/links.ts). A file is drawn by who knows whose it is (FileName); someone in Crew is its words. */
function Link({ href, children }: { href: string; children: ReactNode }) {
  if (!/^(https?|mailto):/i.test(href))
    return (
      <FileName of={refOfLink(plain(href))}>
        <span title={href.startsWith("crew:") ? undefined : href}>{children}</span>
      </FileName>
    );
  return (
    <a
      href={href}
      title={href}
      onClick={(event) => {
        event.preventDefault();
        openLink(href, event);
      }}
    >
      {children}
    </a>
  );
}

/** Words that more words follow. They are added to the ones on screen, which stay as they are, and so does what is selected in them. */
function Growing({ text }: { text: string }) {
  const place = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const letters = place.current!.firstChild as Text | null;
    if (!letters) place.current!.append(text);
    else if (text.startsWith(letters.data)) letters.appendData(text.slice(letters.data.length));
    else letters.data = text;
  }, [text]);
  return <span ref={place} />;
}
