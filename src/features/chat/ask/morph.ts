/** How long a card takes to become its answered row, or its next question. */
const MORPH = { duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

/**
 * Takes the card's edge from the height it had to the one it has, when what it shows is another (`data-shows`). It hears of it before the
 * change is painted. What the person makes grow, a line of their answer, only grows.
 */
export function morphs(card: HTMLElement): () => void {
  let shown = card.dataset.shows;
  let height = card.offsetHeight;
  let moving: Animation | null = null;
  const watch = new ResizeObserver(() => {
    if (moving) return;
    const [from, was] = [height, shown];
    height = card.offsetHeight;
    shown = card.dataset.shows;
    if (was === shown || from === height || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // react-doctor-disable-next-line react-doctor/no-layout-property-animation -- one card, for 180 ms: what is under it has to go with its edge
    moving = card.animate([{ height: `${from}px` }, { height: `${height}px` }], MORPH);
    card.firstElementChild?.animate([{ opacity: 0 }, { opacity: 1 }], MORPH);
    moving.onfinish = moving.oncancel = () => {
      moving = null;
      height = card.offsetHeight;
    };
  });
  watch.observe(card);
  return () => watch.disconnect();
}
