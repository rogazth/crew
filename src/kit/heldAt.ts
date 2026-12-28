/** What the window takes to settle after it changes its size. */
const SETTLES = 300;

/**
 * Where something is now, for what opens from it: that stays there though its button moves or changes its width, until the window changes its size.
 * `settling`: how long it is still coming to its place, in ms.
 */
export function heldAt(element: HTMLElement, settling = 0) {
  const now = () => {
    // Without what it is scaled by as it is pressed.
    const { left, top, width, height } = element.getBoundingClientRect();
    const { offsetWidth, offsetHeight } = element;
    return new DOMRect(left + (width - offsetWidth) / 2, top + (height - offsetHeight) / 2, offsetWidth, offsetHeight);
  };
  const sizeNow = () => `${window.innerWidth} ${window.innerHeight}`;
  let [rect, size, until] = [now(), sizeNow(), performance.now() + settling];
  return {
    contextElement: element,
    getBoundingClientRect: () => {
      if (size !== sizeNow()) [size, until] = [sizeNow(), performance.now() + SETTLES];
      if (performance.now() < until) rect = now();
      return rect;
    },
  };
}
