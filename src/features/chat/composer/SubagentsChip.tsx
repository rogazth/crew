import { Popover } from "@base-ui/react/popover";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { useShallow } from "zustand/shallow";
import { Chip } from "../../../kit/Chip";
import { DrawerHead } from "../../../kit/DrawerHead";
import { isInCorner } from "../../../kit/inCorner";
import { Mark } from "../../../kit/Mark";
import { useSessions } from "../../../state/sessions";
import { openMate } from "../mate";
import { TalkLight } from "../TalkLight";
import { follow, pushRest, type Places } from "./deck";
import { SubagentsSheet } from "./SubagentsSheet";
import { isAt, shownOf, teamOf, wordsOf, type Word } from "./team";
import { useMateRow, useSample, useTeamLook } from "./teamLook";
import "./team.css";

/** What a card takes to leave the deck (team.css). */
const LEAVES_MS = 200;

type Held = { id: string; at: number };
/** `shown`: whoever has a card. `cards`: those, and any that is leaving the deck, where it was. */
type Deck = { shown: readonly string[]; cards: readonly Held[]; words: readonly Word[] };

const cardsOf = (shown: readonly string[]): Held[] => shown.map((id, at) => ({ id, at }));

/** Whoever works for this chat now, as a deck of cards that opens a sheet of them. One alone opens as the chat it is. */
export function SubagentsChip({ sessionId }: { sessionId: string }) {
  const { Menu, Corner } = useTeamLook();
  const sample = useSample(sessionId);
  const ids = useSessions(useShallow(({ rows }) => teamOf(sample?.rows ?? rows, sessionId)));
  const shown = useSessions(useShallow(({ rows }) => shownOf(ids, (id) => (sample?.rows ?? rows)[id]?.provider ?? "")));
  const team = useSessions(useShallow(({ rows }) => ids.flatMap((id) => isAt((sample?.rows ?? rows)[id]) ?? [])));
  const [deck, setDeck] = useState<Deck>({ shown: [], cards: [], words: [] });
  const [open, setOpen] = useState(false);
  const place = useRef<HTMLSpanElement>(null);
  if (deck.shown !== shown) {
    const now = cardsOf(shown);
    setDeck({ shown, cards: [...now, ...deck.cards.filter(({ id }) => !shown.includes(id))], words: deck.words });
    if (ids.length === 0) setOpen(false);
  }
  const words = team.length ? wordsOf(team) : deck.words;
  if (team.length && said(words) !== said(deck.words)) setDeck((held) => ({ ...held, words }));

  useEffect(() => {
    const timer = setTimeout(() => setDeck((held) => (held.cards.some(({ id }) => !held.shown.includes(id)) ? { ...held, cards: cardsOf(held.shown) } : held)), LEAVES_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  const count = deck.cards.length;
  useMoves(place, `${said(words)} ${ids.join(" ")} ${count}`);

  const alone = ids.length === 1 && !open;
  const change = (next: boolean, { reason, event, cancel }: Popover.Root.ChangeEventDetails) => {
    if (!next && reason !== "escape-key" && isInCorner(event)) cancel();
    else if (next && alone) openMate(ids[0]!);
    else setOpen(next);
  };
  const loud = words.some(({ of }) => of !== "working");
  return (
    <span ref={place} className="contents">
      {count > 0 && (
        <Popover.Root open={open} onOpenChange={change}>
          <Popover.Trigger
            render={
              <Chip
                aria-label={said(words)}
                {...(alone && { "aria-haspopup": undefined, "aria-expanded": undefined })}
                inert={ids.length === 0}
                data-gone={ids.length === 0 || undefined}
                className="deck-chip flex-none"
                picture={
                  <span className="deck" style={{ "--cards": Math.max(1, shown.length) } as CSSProperties}>
                    {/* Always in one order: a card that is moved in the page forgets where it was, and jumps. */}
                    {deck.cards.toSorted((a, b) => a.id.localeCompare(b.id)).map(({ id, at }) => (
                      <DeckCard key={id} id={id} at={at} over={shown.length - at} gone={!shown.includes(id)} />
                    ))}
                  </span>
                }
              />
            }
          >
            <span aria-hidden className={`deck-words ${loud ? "" : "@max-[420px]/chat:hidden"}`}>
              {words.map(({ key, text, of }) => (
                <span key={key} data-word className={`${WORDS[of]} ${loud && of === "working" ? "@max-[520px]/chat:hidden" : ""}`}>
                  {of === "working" && key.endsWith(" at") ? <Lit text={text} /> : text}
                </span>
              ))}
            </span>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner anchor={() => place.current?.closest(".writer") ?? null} side="top" sideOffset={8} collisionPadding={8} className={`no-drag z-40 w-(--anchor-width) ${Menu ? "mates-room" : ""}`}>
              <Popover.Popup aria-label="Subagents" className="floats sheet team">
                <DrawerHead />
                {Menu ? <Menu key={sample?.of} ids={ids} /> : <SubagentsSheet ids={ids} />}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      )}
      {Corner && (open || alone) && <Corner sessionId={sessionId} />}
    </span>
  );
}

const said = (words: readonly Word[]) => words.map(({ text }) => text).join(" ");
const WORDS = { asks: "text-info", stopped: "text-bad", working: "" };

/** A light goes over the word, and not over the comma after it. */
const Lit = ({ text }: { text: string }) => (
  <>
    <TalkLight className="inline-block align-top">{text.replace(",", "")}</TalkLight>
    {text.endsWith(",") && ","}
  </>
);

function DeckCard({ id, at, over, gone }: { id: string; at: number; over: number; gone: boolean }) {
  const provider = useMateRow(id, (row) => row?.provider ?? "");
  return (
    <span data-card={id} data-gone={gone || undefined} className="deck-card" style={{ "--at": at, zIndex: over } as CSSProperties}>
      <Mark provider={provider} size={12} />
    </span>
  );
}

/** What stays goes to its new place each time they are others: the words, and what comes after them in the tray. */
function useMoves(place: RefObject<HTMLElement | null>, now: string) {
  const held = useRef<{ words: Places; wide: number }>({ words: new Map(), wide: 0 });
  useLayoutEffect(() => {
    const chip = place.current!.querySelector<HTMLElement>(".deck-chip");
    const was = held.current;
    const wide = chip ? chip.offsetWidth + 2 : 0;
    if (wide !== was.wide) pushRest(place.current!, was.wide - wide);
    was.wide = wide;
    if (!chip) return was.words.clear();
    const parts = [...chip.querySelectorAll<HTMLElement>("[data-word]")];
    const placeOf = (part: HTMLElement) => part.offsetLeft - chip.offsetLeft;
    follow(parts, placeOf, was.words);
    // A narrower chat hides some of them: they were never seen to move.
    const watch = new ResizeObserver(() => {
      was.wide = chip.offsetWidth + 2;
      for (const part of parts) was.words.set(part, placeOf(part));
    });
    watch.observe(chip);
    return () => watch.disconnect();
  }, [place, now]);
}
