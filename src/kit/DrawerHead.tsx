import { useLayoutEffect, useRef } from "react";
import { useMedia } from "./useMedia";
import { PHONE } from "../lib/media";
import { closeDrawer, hold } from "./drawers";
import { Icon } from "./Icon";
import { Turns } from "./Turns";
import "./drawer.css";

/**
 * The first thing in what floats (popup.ts). On a phone nothing floats: what a button opens comes up from the foot of the window, as wide as it,
 * and what opens from it takes its place, as cards of a pile. This is its head there, and what makes it one; elsewhere it is nothing.
 * `title`: for one that has no name of its own. `onBack`: what is in it took the place of what was, which it goes back to: another card too.
 */
export const DrawerHead = ({ title, onBack }: { title?: string | undefined; onBack?: (() => void) | undefined }) => useMedia(PHONE) && <Head name={title} onBack={onBack} />;

function Head({ name, onBack }: { name: string | undefined; onBack: (() => void) | undefined }) {
  const head = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLElement>(null);
  const title = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const card = head.current!.closest<HTMLElement>(".floats")!;
    const said = name ?? nameOf(card);
    // What starts with its own title has it.
    title.current!.textContent = head.current!.nextElementSibling?.textContent.startsWith(said) ? "" : said;
  }, [name]);
  useLayoutEffect(() => {
    const card = head.current!.closest<HTMLElement>(".floats")!;
    // A flex gap sits outside the strip's margin, and would drop the title by that much.
    const gap = Number.parseFloat(getComputedStyle(card).rowGap) || 0;
    if (gap) bar.current!.style.marginBottom = `${-20 - gap}px`;
    return hold({ root: card.parentElement!, card, popup: true });
  }, []);
  return (
    <>
      {/* What has a search gives it the focus of whatever else is pressed. */}
      <i ref={bar} aria-hidden className="drawer-grip" onMouseDown={(event) => event.preventDefault()} />
      <div ref={head} className="drawer-head" onMouseDown={(event) => event.preventDefault()}>
        <button type="button" tabIndex={-1} aria-label="Back" className="drawer-back" data-on={onBack && ""} onClick={onBack ?? closeDrawer}>
          <Icon name="chevron-left" size={22} />
        </button>
        <span ref={title} aria-hidden className="drawer-title" />
        <Turns of={onBack ? (name ?? "") : null} back={!onBack} card={() => head.current!.closest<HTMLElement>(".floats")!} />
      </div>
    </>
  );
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

/** The same for a dialog, which has a head of its own: only what it is dragged by. It stays at the top as the card is scrolled. */
export const DrawerGrip = () => useMedia(PHONE) && <Grip />;

function Grip() {
  const grip = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const card = grip.current!.closest<HTMLElement>("[role=dialog]")!;
    return hold({ root: card.parentElement!.closest<HTMLElement>("[data-open]") ?? card, card, popup: false });
  }, []);
  return <i ref={grip} aria-hidden className="drawer-grip" onMouseDown={(event) => event.preventDefault()} />;
}
