import { Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { ahead, useAhead } from "../../../kit/ahead";
import { canName, type Asked } from "../../../lib/composing";
import { envOfSession } from "../../../lib/client/registry";
import { lightOf } from "../../../state/arrange";
import { useChatMachine } from "../../../state/chatMachine";
import { lastSent, openChatDraft, watchLetters } from "../../../state/composer";
import { attachFiles, attachPath } from "../../../state/draftFiles";
import { changeDraft } from "../../../state/drafts";
import { matches, PHONE } from "../../../lib/media";
import { readAgent } from "../../../state/models";
import { whileFieldShows } from "../../../state/fieldFocus";
import { newRoutineIn } from "../../../state/newRoutines";
import { sendWritten } from "../../../state/newSessions";
import { isPicture } from "../../../state/thumbnails";
import { useSessions } from "../../../state/sessions";
import { Attachments } from "./Attachments";
import { dropOnChat } from "./drops";
import { getRich, openField, type Field } from "./field";
import { Notice } from "./Notice";
import type { Pick } from "./Sheet";
import { pressSheet, wordLit } from "./sheetKeys";
import type { RichField } from "./rich/richField";
import { Tools, type Pop } from "./Tools";
import { Tray } from "./Tray";

const SHEET = ahead(() => import("./Sheet"));
/** What the field draws of tags and links. It is here before any of them is: it comes with what finds them. */
const PARTS = ahead(getRich);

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
  const [rich, setRich] = useState<RichField | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const place = useRef<HTMLDivElement>(null);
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
    const drops = dropOnChat(root.current!.closest<HTMLElement>(".chat")!, sessionId);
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

  // The field is its own (field.ts), and is made once: another session may take the place of this one while the person writes.
  const start = useEffectEvent((): Field => openField(place.current!, sessionId, hint, { asked: setAsked, rich: setRich }));
  useLayoutEffect(() => {
    const made = (field.current = start());
    // Whoever opened the chat with the pointer goes on to write in it.
    if (!matches(PHONE) && document.activeElement?.matches("button:not(:focus-visible), [role=tab]:not(:focus-visible)")) made.focus();
    return () => made.stop();
  }, []);
  useLayoutEffect(() => field.current!.follow(sessionId), [sessionId]);
  useEffect(() => field.current?.hint(hint), [hint]);
  useEffect(() => whileFieldShows(sessionId, field.current!), [sessionId]);

  const close = () => {
    setAdding(false);
    field.current?.leave();
  };
  const sendIt = (waits = false) => {
    if (!off) sendWritten(sessionId, waits);
  };
  const pick = (pick: Pick) => {
    if (pick.kind === "add" && pick.what === "routine") return newRoutineIn(sessionId);
    const { start = 0, end = 0 } = asked ?? {};
    setAdding(false);
    if (pick.kind === "add") return pick.what === "files" ? picker.current?.click() : field.current?.typeWord(pick.what);
    if (pick.kind === "who") return field.current?.mention(pick.who, start, end);
    if (pick.kind === "word") return field.current?.type(pick.word, start, end);
    // A picture is to be seen, and a name that would not be read back whole goes with the message too.
    if (canName(pick.file.relative) && !isPicture(pick.file)) return field.current?.file(pick.file, start, end);
    field.current?.type("", start, end);
    attachPath(sessionId, pick.file);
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
    if (key && !pressMenu(key, field.current!.words()) && key === "Enter") sendIt();
  };

  const press = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const { key, shiftKey, altKey, metaKey, ctrlKey } = event;
    drop();
    if (open && ready.current !== open && !shiftKey && (key === "Enter" || key === "Tab")) {
      event.preventDefault();
      early.current = { key, timer: setTimeout(() => key === "Enter" && sendIt(), MENU_MS) };
    } else if (!shiftKey && pressMenu(key, field.current!.words())) event.preventDefault();
    else if (key === "Escape" && open) {
      event.preventDefault();
      close();
    } else if (key === "Enter" && !shiftKey) {
      // A phone's keyboard has no other way to go to the next line: there it is sent with its button.
      if ((altKey && !metaKey && !ctrlKey) || matches(PHONE)) return;
      event.preventDefault();
      sendIt(metaKey || ctrlKey);
    } else if (key === "ArrowUp" && !shiftKey && !field.current!.words()) {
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
      <div className="composer">
        <form
          className="write"
          aria-label="Message"
          onSubmit={(event) => {
            event.preventDefault();
            sendIt();
          }}
          // All of it is where one writes, but what floats from it.
          onMouseDown={(event) => {
            const target = event.target as Element;
            if (!event.currentTarget.contains(target) || target.closest("button, img, .write-grow")) return;
            event.preventDefault();
            field.current?.focus();
          }}
        >
          <Attachments
            sessionId={sessionId}
            onHold={(extras, words) => {
              field.current?.hold(extras, words);
              field.current?.focus();
            }}
          />
          {/* First, for a key to be the menu's before it is the field's. */}
          <div ref={place} className="write-grow" onKeyDownCapture={press} onPasteCapture={paste} onFocus={() => void openChatDraft(sessionId)} onInput={() => adding && setAdding(false)} />
          <Tools
            sessionId={sessionId}
            off={off}
            adding={adding}
            pop={pop}
            onPop={setPop}
            onAdd={(what) => {
              if (what) return pick({ kind: "add", what });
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
      {/* Out of the form: what is pressed in a link's card is not the message's. */}
      {rich && (
        <Suspense>
          <PARTS.Part field={rich} />
        </Suspense>
      )}
    </div>
  );
}
