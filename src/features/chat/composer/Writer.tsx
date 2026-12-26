import { Suspense, useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { ahead, useAhead } from "../../../kit/ahead";
import type { Asked } from "../../../lib/composing";
import { envOfSession } from "../../../lib/client/registry";
import { lightOf } from "../../../state/arrange";
import { useChatMachine } from "../../../state/chatMachine";
import { lastSent, openChatDraft, watchLetters } from "../../../state/composer";
import { attachFiles, attachPath } from "../../../state/draftFiles";
import { changeDraft } from "../../../state/drafts";
import { readAgent } from "../../../state/models";
import { whileFieldShows } from "../../../state/fieldFocus";
import { sendWritten } from "../../../state/newSessions";
import { useSessions } from "../../../state/sessions";
import { Attachments } from "./Attachments";
import { takeDrops } from "./drops";
import { bindField, type Field } from "./field";
import { Notice } from "./Notice";
import { Queue } from "./Queue";
import type { Pick } from "./Sheet";
import { pressSheet, wordLit } from "./sheetKeys";
import { Tools, type Pop } from "./Tools";
import { Tray } from "./Tray";

const SHEET = ahead(() => import("./Sheet"));

function useHint(sessionId: string, fresh: boolean): string {
  // Not for one of its subagents: that is asked in a chat of its own.
  const asks = useSessions((state) => state.rows[sessionId] !== undefined && lightOf(state.rows[sessionId]) === "asks");
  return fresh ? "Ask anything" : asks ? "Answer above, or write here" : "Write a message";
}

/** The longest a key waits for its menu: then the words are only words. */
const MENU_MS = 1000;

/** The field and all that goes with it. What is typed is the browser's and the draft's: nothing here is drawn for it. */
export function Writer({ sessionId, fresh }: { sessionId: string; fresh: boolean }) {
  const [asked, setAsked] = useState<Asked | null>(null);
  const [adding, setAdding] = useState(false);
  const [pop, setPop] = useState<Pop>(null);
  const [over, setOver] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<Field | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  /** What the menu on screen is for, once it has all of it. */
  const ready = useRef<Asked | "add" | null>(null);
  /** The key that came before that. */
  const early = useRef<{ key: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const provider = useSessions((state) => state.rows[sessionId]?.provider ?? "");
  const off = useChatMachine(sessionId) !== null;
  const hint = useHint(sessionId, fresh);
  useAhead(SHEET);
  const open = adding ? "add" : asked;

  useEffect(() => {
    // What was written in another window is there when one comes back to this one.
    const look = () => void openChatDraft(sessionId);
    look();
    window.addEventListener("focus", look);
    const drops = takeDrops(root.current!.closest<HTMLElement>(".chat")!, { over: setOver, files: (files) => attachFiles(sessionId, files) });
    const letters = watchLetters(sessionId);
    return () => {
      window.removeEventListener("focus", look);
      clearTimeout(early.current?.timer);
      drops();
      letters();
    };
  }, [sessionId]);
  useEffect(() => {
    if (!off) readAgent(envOfSession(sessionId), provider);
  }, [sessionId, provider, off]);

  useEffect(() => whileFieldShows(sessionId, () => field.current?.focus()), [sessionId]);

  const start = (area: HTMLTextAreaElement | null) => {
    const bound = bindField(area!, sessionId, setAsked);
    field.current = bound;
    // Whoever opened the chat with the pointer goes on to write in it.
    if (document.activeElement?.matches("button:not(:focus-visible), [role=tab]:not(:focus-visible)")) bound.focus();
    return () => bound.stop();
  };

  const close = () => {
    setAdding(false);
    field.current?.leave();
  };
  const sendIt = () => {
    if (!off) sendWritten(sessionId);
  };
  const pick = (pick: Pick) => {
    const { start = 0, end = 0 } = asked ?? {};
    setAdding(false);
    if (pick.kind === "add") return pick.what === "files" ? picker.current?.click() : field.current?.typeWord(pick.what);
    if (pick.kind === "who") return field.current?.mention(pick.who, start, end);
    field.current?.type(pick.kind === "word" ? pick.word : "", start, end);
    if (pick.kind === "file") attachPath(sessionId, pick.file);
    if (pick.kind === "crew") setPop(pick.name as Pop);
  };

  /** Whether the key was the menu's. A name typed whole is what was meant: Enter is not for the menu then. */
  const pressMenu = (key: string, words: string): boolean => {
    const list = open && root.current?.querySelector("[role=listbox]");
    const whole = key === "Enter" && asked && list && wordLit(list) === words.slice(asked.start, asked.end);
    return Boolean(list && !whole && pressSheet(list, key));
  };
  const drop = () => {
    if (early.current) clearTimeout(early.current.timer);
    early.current = null;
  };
  /** The menu has come to what was typed: the key that was before it is for this. */
  const arrive = () => {
    ready.current = open;
    const key = early.current?.key;
    drop();
    if (key && !pressMenu(key, root.current!.querySelector("textarea")!.value) && key === "Enter") sendIt();
  };

  const press = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    const { key, shiftKey, currentTarget: area } = event;
    drop();
    if (open && ready.current !== open && !shiftKey && (key === "Enter" || key === "Tab")) {
      event.preventDefault();
      early.current = { key, timer: setTimeout(() => key === "Enter" && sendIt(), MENU_MS) };
    } else if (!shiftKey && pressMenu(key, area.value)) event.preventDefault();
    else if (key === "Escape" && open) {
      event.preventDefault();
      close();
    } else if (key === "Enter" && !shiftKey) {
      event.preventDefault();
      sendIt();
    } else if (key === "ArrowUp" && !shiftKey && !area.value) {
      const last = lastSent(sessionId);
      if (!last) return;
      event.preventDefault();
      changeDraft(sessionId, () => last);
    }
  };

  const paste = (event: ClipboardEvent) => {
    const { files } = event.clipboardData;
    // Words copied with a picture of them are words.
    if (files.length === 0 || event.clipboardData.types.includes("text/plain")) return;
    event.preventDefault();
    attachFiles(sessionId, [...files]);
  };

  return (
    <div ref={root} className="writer" onBlur={(event) => event.currentTarget.contains(event.relatedTarget) || setAdding(false)}>
      <Notice sessionId={sessionId} fresh={fresh} onModels={() => setPop("model")} />
      {open && (
        <Suspense>
          <SHEET.Part sessionId={sessionId} asked={open} onPick={pick} onReady={arrive} />
        </Suspense>
      )}
      <div className="composer" data-over={over || undefined}>
        <Queue sessionId={sessionId} />
        <form
          className="write"
          aria-label="Message"
          onSubmit={(event) => {
            event.preventDefault();
            sendIt();
          }}
          // All of it is where one writes.
          onMouseDown={(event) => {
            if ((event.target as Element).closest("button, textarea, img")) return;
            event.preventDefault();
            field.current?.focus();
          }}
        >
          <Attachments sessionId={sessionId} />
          <div className="write-grow">
            <textarea ref={start} rows={1} aria-label="Message" placeholder={hint} onKeyDown={press} onPaste={paste} onFocus={() => void openChatDraft(sessionId)} onInput={() => adding && setAdding(false)} />
          </div>
          <Tools
            sessionId={sessionId}
            off={off}
            adding={adding}
            pop={pop}
            onPop={setPop}
            onAdd={() => {
              field.current?.focus();
              setAdding(!adding);
            }}
          />
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={({ currentTarget: input }) => {
              attachFiles(sessionId, [...(input.files ?? [])]);
              input.value = "";
              field.current?.focus();
            }}
          />
        </form>
        <Tray sessionId={sessionId} fresh={fresh} off={off} />
      </div>
    </div>
  );
}
