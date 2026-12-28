import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { Tag } from "../../kit/Tag";
import { aliasOfHost } from "../../lib/browser/machines";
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
} from "../../lib/browser/suggest";
import { displayUrl, filePathOf, isWebUrl, resolveAddress, siteName } from "../../lib/browser/url";
import { controlsOf, goTo, holdField, useAddress } from "../../state/browserControls";
import { suggest } from "../../state/browserHistory";
import { useMachineNamed } from "../../state/browserMachines";
import { useDriven } from "../../state/browserHolds";
import { useSearchTemplate } from "../../state/browserPrefs";
import { browserTab, onTabClosed } from "../../state/tabs";

import { Suggestions } from "./Suggestions";
import { SiteInfo } from "./SiteInfo";
import { choicesOf, goToOpen, rowId, tabsWith, type Choice } from "./suggestions";

/** A page can take the keys back a frame after they were taken from it: they are asked for again for this many. */
const FRAMES = 6;

/** The whole of it, read from its start: a long one shows its site and not its end. */
function selectAll(field: HTMLInputElement) {
  field.setSelectionRange(0, field.value.length, "backward");
  // Once painted, Chromium has scrolled it to its end.
  requestAnimationFrame(() => {
    if (field.selectionStart === 0 && field.selectionEnd === field.value.length) field.scrollLeft = 0;
  });
}

/** Keys that move the caret, and so take what was completed as if it had been typed. */
const CARET = new Set(["ArrowLeft", "ArrowRight", "Home", "End"]);

/** What was left written over each page's address: its tab is come back to with it. */
const lefts = new Map<string, { address: string; draft: string }>();
onTabClosed((_, key) => void (key.startsWith(browserTab("").key) && lefts.delete(key.slice(browserTab("").key.length))));

/** Where the page is, and where to go: at rest its site, and all of its address once it has the keys. */
export function AddressField({ id, workspaceId }: { id: string; workspaceId: string }) {
  const listId = useId();
  const field = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const address = displayUrl(useAddress(id));
  const driven = useDriven(id);
  const template = useSearchTemplate();
  /** What is typed, or null while it says the page's address. */
  const [draft, setDraft] = useState(() => (lefts.get(id)?.address === address ? lefts.get(id)!.draft : null));
  /** The rest of an address that starts as what is typed: it is selected, so the next key replaces it. */
  const [completion, setCompletion] = useState<InlineCompletion | null>(null);
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const [visits, setVisits] = useState<{ url: string; title: string }[]>([]);
  const [tabs, setTabs] = useState<Choice[]>([]);
  const [highlight, setHighlight] = useState<Highlight>(null);
  const asked = useRef(0);
  /** What was typed last, while the end of it may be completed: not after it was deleted from, or pasted. */
  const completes = useRef<string | null>(null);
  const composing = useRef(false);

  const value = draft === null ? address : draft + (completion?.suffix ?? "");
  const there = URL.canParse(address) ? new URL(address) : null;
  const machine = useMachineNamed(there && aliasOfHost(there.hostname));
  const rows = open ? choicesOf(tabs, buildSuggestions(value, resolveAddress(draft ?? value, template), visits, SUGGESTIONS_SHOWN, completion?.url ?? null), SUGGESTIONS_SHOWN) : [];
  const atRest = !focused && draft === null && address !== "";

  useEffect(
    () =>
      holdField(id, () => {
        const take = (left: number) => {
          const input = field.current;
          const at = document.activeElement;
          if (!input) return;
          if (at === input && left === FRAMES) selectAll(input);
          else if (left === FRAMES || at?.tagName === "WEBVIEW") input.focus();
          if (left > 1) requestAnimationFrame(() => take(left - 1));
        };
        take(FRAMES);
      }),
    [id],
  );

  // A page that is gone to while nobody types here takes the place of what was left written.
  const seen = useRef(address);
  useEffect(() => {
    if (seen.current === address) return;
    seen.current = address;
    if (document.activeElement === field.current) return;
    setDraft(null);
    setCompletion(null);
  }, [address]);

  useEffect(() => {
    if (draft === null) lefts.delete(id);
    else lefts.set(id, { address, draft });
  }, [id, address, draft]);

  useLayoutEffect(() => {
    const input = field.current!;
    if (completion && draft !== null && document.activeElement === input) input.setSelectionRange(draft.length, draft.length + completion.suffix.length, "backward");
  }, [completion, draft]);

  const look = async (text: string) => {
    const turn = ++asked.current;
    setTabs(tabsWith(workspaceId, id, text));
    const found = await suggest(text, SUGGESTIONS_FETCHED);
    // Typing goes faster than the answers.
    if (turn !== asked.current) return;
    setVisits(found);
    if (completes.current !== null) setCompletion(inlineCompletion(completes.current, found));
  };
  const settle = () => {
    completes.current = null;
    setDraft(null);
    setCompletion(null);
    setOpen(false);
    setHighlight(null);
  };
  const go = (url: string) => {
    settle();
    // The page takes the keys, now or once it is there.
    field.current?.blur();
    goTo(id, url);
  };
  const pick = ({ tab, url }: Choice) => {
    if (!tab) return go(url);
    settle();
    goToOpen(workspaceId, tab, id);
  };
  const accept = () => {
    if (!completion || draft === null) return;
    completes.current = null;
    setDraft(draft + completion.suffix);
    setCompletion(null);
  };
  const type = (text: string, complete: boolean) => {
    completes.current = complete ? text : null;
    setDraft(text);
    setCompletion(complete ? inlineCompletion(text, visits) : null);
    setHighlight(null);
    setOpen(true);
    void look(text);
  };
  const change = ({ target, nativeEvent }: ChangeEvent<HTMLInputElement>) => {
    const { inputType, data, isComposing } = nativeEvent as InputEvent;
    const atEnd = target.selectionStart === target.value.length;
    const letter = inputType === "insertText" && [...(data ?? "")].length === 1;
    type(target.value, !composing.current && !isComposing && atEnd && letter);
  };
  const press = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    if (CARET.has(key)) return accept();
    if (key === "ArrowDown" || key === "ArrowUp") {
      if (rows.length > 0) setHighlight((lit) => stepHighlight(lit, key === "ArrowDown" ? 1 : -1, rows.length));
    } else if (key === "Enter") {
      const row = chosenRow(rows, highlight) as Choice | null;
      const to = resolveAddress(value, template);
      if (row) pick(row);
      else if (completion) go(completion.url);
      else if (to.kind !== "empty" && (isWebUrl(to.url) || filePathOf(to.url))) go(to.url);
    } else if (key === "Escape") {
      // First what was there comes back, then the keys go to the page.
      if (draft !== null) {
        settle();
        requestAnimationFrame(() => field.current && selectAll(field.current));
      } else if (rows.length > 0) setOpen(false);
      else controlsOf(id)?.focus();
    } else return;
    event.preventDefault();
  };

  return (
    <div ref={box} className="relative mx-1.5 flex h-8 min-w-0 flex-1 items-center rounded-r2 bg-card shadow-lift transition-shadow duration-120 has-[input:focus]:shadow-field">
      <SiteInfo id={id} typing={draft !== null || !address} />
      <div className="relative h-full min-w-0 flex-1">
        <input
          ref={field}
          role="combobox"
          aria-label="Address"
          aria-expanded={rows.length > 0}
          aria-controls={listId}
          aria-activedescendant={highlight ? rowId(listId, highlight.at) : undefined}
          aria-autocomplete="both"
          readOnly={driven}
          placeholder="Address or search"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          value={barText(value, rows, highlight)}
          className={`size-full pr-2.5 outline-none placeholder:text-t3 ${atRest ? "text-transparent" : "text-t1"}`}
          onMouseDown={(event) => {
            // The first press takes all of it, and the next ones put the caret.
            if (document.activeElement === event.currentTarget) return;
            event.preventDefault();
            event.currentTarget.focus();
          }}
          onMouseUp={({ currentTarget }) => {
            if (completion && draft !== null && currentTarget.selectionStart !== draft.length) accept();
          }}
          onFocus={({ currentTarget }) => {
            setFocused(true);
            selectAll(currentTarget);
          }}
          onBlur={() => {
            setFocused(false);
            setOpen(false);
            setHighlight(null);
            setCompletion(null);
            completes.current = null;
            if (!draft?.trim()) setDraft(null);
          }}
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={({ currentTarget }) => {
            composing.current = false;
            if (currentTarget.selectionStart === currentTarget.value.length) type(currentTarget.value, true);
          }}
          onChange={change}
          onKeyDown={press}
        />
        {atRest && (machine && there ? <OnMachine name={machine} url={there} /> : <Site name={siteName(address)} />)}
      </div>
      <Suggestions id={listId} anchor={box} rows={rows} lit={highlight?.at ?? null} onLight={(at) => setHighlight(at === null ? null : { at, by: "pointer" })} onPick={pick} />
    </div>
  );
}

/** A page of another machine: whose it is, and then its `localhost`, as it is read there. */
function OnMachine({ name, url }: { name: string; url: URL }) {
  const path = `${url.pathname}${url.search}${url.hash}`;
  return (
    <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 flex max-w-full items-center gap-1.5 pr-2.5">
      <Tag>{name}</Tag>
      <span className="min-w-0 truncate text-t2">
        localhost{url.port && `:${url.port}`}
        {path !== "/" && path}
      </span>
    </span>
  );
}

/** Cut at its start when it is long: its end is whose it is, and `bank.com.evil.io` is not the bank's. */
function Site({ name }: { name: string }) {
  return (
    <span aria-hidden dir="rtl" className="pointer-events-none absolute inset-y-0 left-0 max-w-full truncate pr-2.5 text-left leading-8 text-t2">
      <bdi dir="ltr">{name}</bdi>
    </span>
  );
}
