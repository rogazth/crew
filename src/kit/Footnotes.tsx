import { useContext, type MouseEvent, type ReactNode } from "react";
import type { Token } from "../lib/markdown";
import { Icon } from "./Icon";
import { NoteNumbers } from "./noteNumbers";

const LIT_MS = 1400;

/** Goes to one end from the other, inside the same text: in sight, lit for a moment, and with the keys on it, so the next press goes back. */
function goTo(text: Element | null, ends: string, label: string, which = 0) {
  const end = [...(text?.querySelectorAll<HTMLElement>(`[data-${ends}]`) ?? [])].filter((one) => one.dataset[ends] === label);
  const to = end[which] ?? end[0];
  if (!to) return;
  to.scrollIntoView({ block: "nearest" });
  to.querySelector<HTMLElement>("[data-goes]")?.focus({ preventScroll: true });
  to.animate([{ backgroundColor: "var(--on)" }, { backgroundColor: "transparent" }], { duration: LIT_MS, easing: "ease-in" });
}
const textOf = (event: MouseEvent) => event.currentTarget.closest(".md");

/** Which of the places that send to a note it was last come from: there it goes back. */
const cameFrom = new WeakMap<Element, Map<string, number>>();

/** Where a text sends to a note: its number, a little over the line. It leads nowhere while the note is not there. */
export function NoteMark({ label, raw }: { label: string; raw: string }) {
  const notes = useContext(NoteNumbers);
  const number = notes?.numbers.get(label);
  if (!notes || number === undefined) return raw;
  if (!notes.there.has(label))
    return (
      <sup className="md-mark" data-unsaid>
        {number}
      </sup>
    );
  const go = (event: MouseEvent) => {
    const text = textOf(event)!;
    const marks = [...text.querySelectorAll<HTMLElement>("[data-mark]")].filter((one) => one.dataset.mark === label);
    const from = cameFrom.get(text) ?? new Map<string, number>();
    cameFrom.set(text, from.set(label, marks.indexOf(event.currentTarget.closest<HTMLElement>("[data-mark]")!)));
    goTo(text, "note", label);
  };
  return (
    <sup className="md-mark" data-mark={label}>
      <button type="button" data-goes aria-label={`Note ${number}`} onClick={go}>
        {number}
      </button>
    </sup>
  );
}

/** The notes of a text, at its foot, each with the way back to where it was sent to. */
export function Footnotes({ notes, sent, draw }: { notes: readonly { label: string; number: number; tokens: Token[] }[]; /** Whether the text sends to it. */ sent: (label: string) => boolean; draw: (tokens: Token[]) => ReactNode }) {
  return (
    <section aria-label="Notes" className="md-notes">
      <ol>
        {notes.map(({ label, number, tokens }) => (
          <li key={label} data-note={label}>
            <span data-unsaid>{number}</span>
            <div>{draw(tokens)}</div>
            {sent(label) && (
              <button type="button" data-goes data-tip="Back to the text" aria-label={`Back to note ${number} in the text`} onClick={(event) => goTo(textOf(event), "mark", label, cameFrom.get(textOf(event)!)?.get(label))}>
                <Icon name="to-mark" size={14} />
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
