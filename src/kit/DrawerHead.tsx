import { Component, useLayoutEffect, useRef } from "react";
import { useMedia } from "./useMedia";
import { PHONE } from "../lib/media";
import { closeDrawer, hold, switchCard } from "./drawers";
import { Icon } from "./Icon";
import "./drawer.css";

/**
 * The first thing in what floats (popup.ts). On a phone nothing floats: what a button opens comes up from the foot of the window, as wide as it,
 * and what opens from it takes its place, as cards of a pile. This is its head there, and what makes it one; elsewhere it is nothing.
 * `title`: for one that has no name of its own. `onBack`: what is in it took the place of what was, which it goes back to: another card too.
 */
export const DrawerHead = ({ title, onBack }: { title?: string | undefined; onBack?: (() => void) | undefined }) => useMedia(PHONE) && <Head name={title} onBack={onBack} />;

function Head({ name, onBack }: { name: string | undefined; onBack: (() => void) | undefined }) {
  const head = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const card = head.current!.closest<HTMLElement>(".floats")!;
    const said = name ?? nameOf(card);
    // What starts with its own title has it.
    title.current!.textContent = head.current!.nextElementSibling?.textContent.startsWith(said) ? "" : said;
  }, [name]);
  useLayoutEffect(() => {
    const card = head.current!.closest<HTMLElement>(".floats")!;
    return hold({ root: card.parentElement!, card, popup: true });
  }, []);
  return (
    // What has a search gives it the focus of whatever else is pressed.
    <div ref={head} className="drawer-head" onMouseDown={(event) => event.preventDefault()}>
      <button type="button" tabIndex={-1} aria-label="Back" className="drawer-back" data-on={onBack && ""} onClick={onBack ?? closeDrawer}>
        <Icon name="chevron-left" size={22} />
      </button>
      <span ref={title} aria-hidden className="drawer-title" />
      <Turns page={onBack ? (name ?? "") : null} card={() => head.current!.closest<HTMLElement>(".floats")!} />
    </div>
  );
}

/** Sees the card as it was before what is in it changes, which only a class is told of. */
class Turns extends Component<{ /** What took the place of what it was opened with; null: nothing did. */ page: string | null; card: () => HTMLElement }> {
  override getSnapshotBeforeUpdate(before: Turns["props"]) {
    return before.page === this.props.page ? null : switchCard(this.props.card(), this.props.page === null);
  }
  override componentDidUpdate(_: Turns["props"], __: object, turn: (() => void) | null) {
    turn?.();
  }
  override render() {
    return null;
  }
}

/** What it is called, or what the button that opens it is. */
function nameOf(card: HTMLElement): string {
  const by = document.getElementById(card.getAttribute("aria-labelledby") ?? "");
  const said = card.getAttribute("aria-label") ?? by?.getAttribute("aria-label") ?? shown(by);
  // Of "Model: Opus", what can be changed.
  return said.replace(/^More (?:for|about) |:.*$/g, "");
}

/** Its words, without what a picture beside them says. */
const shown = (by: HTMLElement | null) => [...(by?.childNodes ?? [])].map((part) => (part instanceof HTMLElement && part.matches("[aria-hidden]") ? "" : part.textContent)).join("");

/** The same for a dialog, which has a head of its own: only what it is dragged by. */
export const DrawerGrip = () => useMedia(PHONE) && <Grip />;

function Grip() {
  const grip = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const card = grip.current!.closest<HTMLElement>("[role=dialog]")!;
    return hold({ root: card.parentElement!.closest<HTMLElement>("[data-open]") ?? card, card, popup: false });
  }, []);
  return <i ref={grip} aria-hidden className="drawer-grip" />;
}
