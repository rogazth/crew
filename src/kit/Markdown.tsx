import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { refOfCode, refOfLink } from "../lib/fileRefs";
import { openLink } from "../lib/links";
import { linesOfPatch } from "../lib/diff";
import { calloutOf, fenceClosed, fenceOf, languageName, markdownReader, plain, uncommented, type CalloutKind, type Token, type Tokens } from "../lib/markdown";
import { footnotesOf, type FootnoteRef } from "../lib/footnotes";
import type { Formula as Written } from "../lib/formulas";
import { isFileHref } from "../lib/pictures";
import { PickMark } from "./Checkbox";
import { CodeBox } from "./CodeBox";
import { useCodeInk, type Reading } from "./codeInk";
import { Diagram } from "./Diagram";
import { Diff } from "./Diff";
import { FileName } from "./FileName";
import { Footnotes, NoteMark } from "./Footnotes";
import { Formula } from "./Formula";
import { Icon, type IconName } from "./Icon";
import { MarkdownNames } from "./markdownNames";
import { MarkdownPictures } from "./markdownPictures";
import { NoteNumbers } from "./noteNumbers";
import { Table } from "./Table";
import "./markdown.css";

/** Whether more is coming right now. */
const Writing = createContext(false);
/** Whether it is coming to this block. */
const Coming = createContext(false);

/**
 * What an agent wrote, as it reads. Only the blocks that are still being written are read again as it grows, and nothing in it is HTML:
 * a tag is drawn as the letters it is. `growing`: more is coming.
 */
export function Markdown({ text, growing = false, className }: { text: string; growing?: boolean; className?: string }) {
  const [read] = useState(markdownReader);
  const blocks = read(text, growing);
  const drawing = blocks.map((token, at) => <Block key={at} token={token} growing={growing} coming={growing && at === blocks.length - 1} />);
  return (
    <div className={`md ${className ?? ""}`}>
      <Writing value={growing}>{text.includes("[^") ? <Noted blocks={blocks}>{drawing}</Noted> : drawing}</Writing>
    </div>
  );
}

/** A text that sends to notes, and the notes, at its foot wherever they were written. */
function Noted({ blocks, children }: { blocks: Token[]; children: ReactNode }) {
  const growing = useContext(Writing);
  const { numbers, sent, notes } = footnotesOf(blocks, growing);
  return (
    <NoteNumbers value={{ numbers, there: new Set(notes.map(({ label }) => label)) }}>
      {children}
      {notes.length > 0 && <Footnotes notes={notes} sent={(label) => sent.has(label)} draw={(tokens) => tokens.map((token, at) => <Block key={at} token={token} growing={growing} coming={false} />)} />}
    </NoteNumbers>
  );
}

/** One that was ever growing is drawn that way for good: its letters stay in place when it ends, and what is selected in them too. */
function Block({ token, growing, coming }: { token: Token; growing: boolean; coming: boolean }) {
  const [grew] = useState(growing);
  return <Coming value={coming}>{draw(token, 0, grew)}</Coming>;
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
      return (
        <Tag key={key} className="md-title">
          {inside()}
        </Tag>
      );
    }
    case "paragraph":
      return <p key={key}>{inside()}</p>;
    case "blockquote":
      return <Quote key={key} quote={token as Tokens.Blockquote} grew={grew} />;
    case "formula":
      return <Formula key={key} formula={token as Written} />;
    case "list":
      return <List key={key} list={token as Tokens.List} grew={grew} />;
    case "code":
      return <Code key={key} code={token as Tokens.Code} grew={grew} />;
    case "table":
      return <Sheet key={key} table={token as Tokens.Table} grew={grew} />;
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
        <Link key={key} href={(token as Tokens.Link).href} words={plain(token.text as string)}>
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
    case "footnoteRef":
      return <NoteMark key={key} label={(token as FootnoteRef).label} raw={token.raw} />;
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

const CALLOUTS: Record<CalloutKind, { icon: IconName; says: string; warns?: boolean }> = {
  note: { icon: "info", says: "Note" },
  tip: { icon: "thought", says: "Tip" },
  important: { icon: "info", says: "Important" },
  warning: { icon: "alert", says: "Warning", warns: true },
  caution: { icon: "alert", says: "Caution", warns: true },
};

/** Someone's words; or, when it opens saying what it is, that, with its picture for the word. */
function Quote({ quote, grew }: { quote: Tokens.Blockquote; grew: boolean }) {
  const callout = calloutOf(quote);
  if (!callout) return <blockquote>{drawn(quote.tokens, grew)}</blockquote>;
  const { icon, says, warns } = CALLOUTS[callout.kind];
  return (
    <div role="note" aria-label={says} className="md-callout" data-warns={warns}>
      <Icon name={icon} />
      <div>{drawn(callout.tokens, grew)}</div>
    </div>
  );
}

function List({ list, grew }: { list: Tokens.List; grew: boolean }) {
  const Tag = list.ordered ? "ol" : "ul";
  return (
    <Tag {...(list.ordered && list.start !== 1 ? { start: Number(list.start) } : {})}>
      {list.items.map((item, at) => (
        <li key={at} data-task={item.task ? (item.checked ? "done" : "open") : undefined}>
          {item.task && (
            <span role="img" aria-label={item.checked ? "Done" : "Not done"} className="md-task">
              <PickMark on={Boolean(item.checked)} />
            </span>
          )}
          {drawn(item.tokens, grew)}
        </li>
      ))}
    </Tag>
  );
}

/** Only the last block has more to come, and only there can a table have it. */
const Sheet = ({ table, grew }: { table: Tokens.Table; grew: boolean }) => <Table table={table} coming={useContext(Coming)} draw={(tokens) => drawn(tokens, grew)} />;

/** By what its fence says it is: a drawing, a change, or code. */
function Code({ code, grew }: { code: Tokens.Code; grew: boolean }) {
  const { language, file } = fenceOf(code.lang);
  const open = grew && !fenceClosed(code.raw);
  if (/^mermaid$/i.test(language)) return <Diagram text={code.text} open={open} />;
  const head = file ? (
    <FileName of={refOfCode(file)}>
      <span className="select-text">{file}</span>
    </FileName>
  ) : (
    // It is on no message: the search of the chat does not look at it.
    languageName(language) && <span data-unsaid>{languageName(language)}</span>
  );
  if (/^(?:diff|patch)$/i.test(language))
    return (
      <CodeBox head={head} text={code.text}>
        <pre className="sides" data-by-scroll tabIndex={0}>
          <Diff lines={linesOfPatch(code.text)} />
        </pre>
      </CodeBox>
    );
  return <Lines text={code.text} language={language} head={head} open={open} grew={grew} />;
}

/** Its colours come after its words. */
function Lines({ text, language, head, open, grew }: { text: string; language: string; head: ReactNode; open: boolean; grew: boolean }) {
  const [block, read] = useCodeInk(text, language, open);
  return (
    <CodeBox ref={block} head={head} text={text}>
      <pre className="sides" data-by-scroll tabIndex={0}>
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
    </CodeBox>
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

/** Opens beside, or out with ⌘ (lib/links.ts). A file is drawn by who knows whose it is (FileName), and so is someone in Crew. */
function Link({ href, words, children }: { href: string; words?: string; children: ReactNode }) {
  const name = useContext(MarkdownNames);
  if (href.startsWith("crew:") && words?.startsWith("@")) return name ? name(plain(href).slice("crew:".length), words.slice(1)) : children;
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
