import { HistoryIcon, SearchIcon } from "lucide-react";
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import * as api from "../../lib/api";
import {
  barText,
  buildSuggestions,
  chosenRow,
  inlineCompletion,
  stepHighlight,
  SUGGESTIONS_FETCHED,
  SUGGESTIONS_SHOWN,
  type Highlight,
  type InlineCompletion,
  type Suggestion,
} from "../../lib/browser/suggest";
import { addressParts, displayUrl, resolveAddress, type AddressParts } from "../../lib/browser/url";

export type AddressBarHandle = {
  focus(): void;
  /** The page took focus: a click inside the guest never reaches this document, so nothing else closes the list. */
  dismiss(): void;
};

type Props = {
  ref: Ref<AddressBarHandle>;
  url: string;
  searchTemplate: string;
  onNavigate: (url: string) => void;
  /** Escape with nothing to close hands the keyboard back to the page. */
  onLeave: () => void;
  /** At the start of the field while it shows the page: the site chip. Typing swaps it for a search glyph. */
  leading?: ReactNode;
  /** At the end of the field: the zoom and anything else about this page that isn't its address. */
  trailing?: ReactNode;
  /** The page is not the person's to navigate right now (an agent holds it): the address reads, and can be copied, but takes no typing. */
  disabled?: boolean;
};

/** The guest can take focus back a frame after we take it, so ⌘L keeps asking for a few frames. */
const FOCUS_FRAMES = 6;

/** The whole address, read from its start: a long one shows its host, not its tail. */
function selectAll(el: HTMLInputElement) {
  el.setSelectionRange(0, el.value.length, "backward");
  // Chromium scrolls a selected field to its end once it paints; the start goes back in view after.
  requestAnimationFrame(() => {
    if (el.selectionStart === 0 && el.selectionEnd === el.value.length) el.scrollLeft = 0;
  });
}

/** Keys that move the caret: any of them takes a completion as typed. */
const CARET_KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End"]);

export function AddressBar({ ref, url, searchTemplate, onNavigate, onLeave, leading, trailing, disabled = false }: Props) {
  const input = useRef<HTMLInputElement>(null);
  // null while the bar shows the page's URL; what was typed while it has focus.
  const [draft, setDraft] = useState<string | null>(null);
  // The rest of a visited address after what was typed, selected so the next key replaces it.
  const [completion, setCompletion] = useState<InlineCompletion | null>(null);
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<{ url: string; title: string }[]>([]);
  const [highlight, setHighlight] = useState<Highlight>(null);
  const asked = useRef(0);
  // Whether the last edit may be completed: typing at the end may, a deletion or a paste may not.
  const completable = useRef(false);
  const composing = useRef(false);
  const typed = useRef("");

  const page = displayUrl(url);
  const value = draft === null ? page : draft + (completion?.suffix ?? "");
  const rows = open
    ? buildSuggestions(value, resolveAddress(draft ?? value, searchTemplate), history, SUGGESTIONS_SHOWN, completion?.url ?? null)
    : [];
  // A row the arrows chose previews in the bar; one under the pointer is only lit. The list keeps following what was typed.
  const shown = barText(value, rows, highlight);
  // At rest the field reads like Chrome's: the host to read, the rest dimmed. Focus brings the URL back.
  const parts = !focused && draft === null ? addressParts(page) : null;
  const editing = draft !== null || !page;

  useImperativeHandle(ref, () => ({
    focus() {
      if (disabled) return;
      let frame = 0;
      const attempt = () => {
        const el = input.current;
        if (!el) return;
        if (document.activeElement !== el) {
          el.focus();
          selectAll(el);
        }
        if (++frame < FOCUS_FRAMES) requestAnimationFrame(attempt);
      };
      attempt();
    },
    dismiss: () => setOpen(false),
  }));

  // A navigation while the bar is unfocused replaces a left-behind draft, so it never sits over a new page.
  useEffect(() => {
    if (document.activeElement !== input.current) {
      setDraft(null);
      setCompletion(null);
    }
  }, [url]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("blur", close);
    return () => window.removeEventListener("blur", close);
  }, [open]);

  // The completed part is selected, as Chrome does: typing replaces it, Backspace removes it.
  useLayoutEffect(() => {
    const el = input.current;
    if (!completion || draft === null || !el || document.activeElement !== el) return;
    el.setSelectionRange(draft.length, draft.length + completion.suffix.length, "backward");
  }, [completion, draft]);

  function suggest(text: string) {
    const ask = ++asked.current;
    void api
      .browserHistorySuggest(text, SUGGESTIONS_FETCHED)
      .then((entries) => {
        // Typing outruns the daemon now and then; only the newest answer counts.
        if (ask !== asked.current) return;
        const visits = entries.map((entry) => ({ url: entry.url, title: entry.title }));
        setHistory(visits);
        if (completable.current) setCompletion(inlineCompletion(typed.current, visits));
      })
      .catch(() => {});
  }

  function go(target: string) {
    setDraft(null);
    setCompletion(null);
    setOpen(false);
    setHighlight(null);
    onNavigate(target);
  }

  /** The completion becomes what was typed: the caret moved into it, or the bar lost focus. */
  function accept() {
    if (!completion || draft === null) return;
    setDraft(draft + completion.suffix);
    setCompletion(null);
    completable.current = false;
  }

  function revert() {
    setDraft(null);
    setCompletion(null);
    setOpen(false);
    setHighlight(null);
    completable.current = false;
    requestAnimationFrame(() => input.current && selectAll(input.current));
  }

  function edit(text: string, complete: boolean) {
    typed.current = text;
    completable.current = complete;
    setDraft(text);
    setCompletion(complete ? inlineCompletion(text, history) : null);
    setHighlight(null);
    setOpen(true);
    suggest(text);
  }

  function onChange(event: ChangeEvent<HTMLInputElement>) {
    const el = event.target;
    const native = event.nativeEvent as InputEvent;
    // One character typed at the end completes; a paste, a deletion, an edit in the middle and an
    // IME still composing do not. A composed word completes once it is committed.
    const atEnd = el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
    const one = native.inputType === "insertText" && [...(native.data ?? "")].length === 1;
    edit(el.value, !composing.current && !native.isComposing && atEnd && one);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (disabled) {
      if (event.key === "Escape") onLeave();
      return;
    }
    if (CARET_KEYS.has(event.key)) {
      accept();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (rows.length === 0) return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setHighlight((lit) => stepHighlight(lit, step, rows.length));
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      // A row only the pointer lit is not chosen: Enter goes where the typing says.
      const picked = chosenRow(rows, highlight);
      if (picked) return go(picked.url);
      if (completion) return go(completion.url);
      const address = resolveAddress(value, searchTemplate);
      if (address.kind !== "empty") go(address.url);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      // The first Escape puts the page's address back; the next one hands the keyboard to the page.
      if (draft !== null) return revert();
      if (open && rows.length > 0) {
        setOpen(false);
        return;
      }
      onLeave();
    }
  }

  // Rows appear (and shift while filtering) under a still pointer and the browser answers with
  // mouse events. Only a pointer that actually travelled may light a row.
  const pointer = useRef<{ x: number; y: number } | null>(null);
  function hoverAt(index: number) {
    return (event: React.MouseEvent) => {
      const last = pointer.current;
      pointer.current = { x: event.screenX, y: event.screenY };
      if (!last || (last.x === event.screenX && last.y === event.screenY)) return;
      setHighlight({ at: index, by: "pointer" });
    };
  }

  return (
    <div className="@container relative min-w-0 flex-1" data-tauri-drag-region="false">
      <div
        className={`flex h-7 items-center rounded-chrome ring-1 transition-[background-color,box-shadow] duration-150 ${
          focused ? "bg-canvas ring-border-strong" : "bg-card ring-transparent"
        }`}
      >
        {editing || !leading ? (
          <span aria-hidden className="flex h-full w-8 shrink-0 items-center justify-center text-icon">
            <SearchIcon className="size-3.5" />
          </span>
        ) : (
          leading
        )}
        <div className={`relative h-full min-w-0 flex-1 ${disabled ? "opacity-60" : ""}`}>
          <input
            ref={input}
            value={shown}
            aria-label="Address"
            readOnly={disabled}
            aria-disabled={disabled || undefined}
            placeholder="Search or enter address"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            onMouseDown={(event) => {
              // The first click takes the whole address, as ⌘L does; later clicks place the caret.
              if (document.activeElement === event.currentTarget) return;
              event.preventDefault();
              event.currentTarget.focus();
            }}
            // A click inside a completion takes it as typed, caret where it landed.
            onMouseUp={() => {
              const el = input.current;
              if (completion && draft !== null && el && el.selectionStart !== draft.length) accept();
            }}
            onFocus={(event) => {
              setFocused(true);
              selectAll(event.currentTarget);
              // A blank tab offers recent pages straight away; a loaded one waits for typing.
              if (!value && !disabled) {
                setOpen(true);
                suggest("");
              }
            }}
            // Leaving the bar keeps what was typed, without what the bar added; a blank bar goes back to the page's URL.
            onBlur={() => {
              setFocused(false);
              setOpen(false);
              setHighlight(null);
              setCompletion(null);
              completable.current = false;
              if (!draft?.trim()) setDraft(null);
            }}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={(event) => {
              composing.current = false;
              const el = event.currentTarget;
              if (el.selectionStart === el.value.length) edit(el.value, true);
            }}
            onChange={onChange}
            onKeyDown={onKeyDown}
            className={`h-full w-full bg-transparent pr-2 leading-7 outline-none placeholder:text-placeholder ${
              parts ? "text-transparent" : "text-text"
            }`}
          />
          {parts && <Address parts={parts} />}
        </div>
        {trailing}
      </div>
      {rows.length > 0 && (
        <div
          role="listbox"
          aria-label="Suggestions"
          // The pointer's light goes with it; a row the arrows chose stays chosen.
          onMouseLeave={() => setHighlight((lit) => (lit?.by === "pointer" ? null : lit))}
          className="absolute top-full right-0 left-0 z-20 mt-1 rounded-lg bg-surface p-1 shadow-float"
        >
          {rows.map((row, at) => (
            <Row
              key={row.url}
              row={row}
              active={at === highlight?.at}
              onHover={hoverAt(at)}
              onPick={() => go(row.url)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The page's address over the idle field. The host keeps its end when it
 * doesn't fit, since the end is the site that owns it: `login.bank.com.evil.io`
 * must not read as the bank. A file keeps its name, its folder gives way:
 * the main part never shrinks, it is only capped at the field's width.
 */
function Address({ parts }: { parts: AddressParts }) {
  const [main, rest] = parts.kind === "host" ? [parts.host, parts.path] : [parts.name, parts.folder];
  const strong = (
    <span key="main" dir="rtl" className="max-w-full shrink-0 truncate text-text">
      <span dir="ltr" className="[unicode-bidi:isolate]">
        {main}
      </span>
    </span>
  );
  const dim = rest && (
    <span key="rest" className="min-w-0 truncate text-text-muted">
      {rest}
    </span>
  );
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 flex pr-2 leading-7 whitespace-pre">
      {parts.kind === "host" ? [strong, dim] : [dim, strong]}
    </div>
  );
}

const ICON = "size-3.5 shrink-0 text-text-muted";

function Row({
  row,
  active,
  onHover,
  onPick,
}: {
  row: Suggestion;
  active: boolean;
  onHover: (event: React.MouseEvent) => void;
  onPick: () => void;
}) {
  const detail = row.title.trim() ? row.url : null;
  return (
    <button
      type="button"
      role="option"
      aria-selected={active}
      tabIndex={-1}
      // Keeps focus in the input, so the click lands before blur closes the list.
      onMouseDown={(event) => event.preventDefault()}
      onMouseMove={onHover}
      onClick={onPick}
      className={`flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left ${active ? "bg-selected text-text" : "text-text-muted"}`}
    >
      <HistoryIcon className={ICON} />
      <span className="min-w-0 truncate text-text">{row.label}</span>
      {detail && <span className="min-w-0 shrink-[3] truncate text-[12px] text-text-muted">{detail}</span>}
    </button>
  );
}
