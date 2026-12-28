const MOVE = { duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };
const FAR = 24;

/**
 * The ref of a step (Steps.tsx). When another takes its place, that one comes from the side the person is going to, and what is seen of this one goes to
 * the other: a copy, so nothing of it goes on working.
 */
export function slides(step: HTMLElement | null) {
  const stage = step?.parentElement;
  if (!step || !stage) return;
  return () => {
    // It is in the page still. What is copied out of it does not scroll by itself.
    const lists = [...step.querySelectorAll("[data-fade]")].map((list) => list.scrollTop);
    const view = stage.closest("[data-fade]");
    const gone = view?.scrollTop ?? 0;
    queueMicrotask(() => {
      // React takes a ref away also from what stays.
      if (step.isConnected || !stage.isConnected) return;
      view?.scrollTo(0, 0);
      const next = stage.firstElementChild;
      if (!next || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const from = stage.dataset.back === undefined ? FAR : -FAR;
      next.animate({ opacity: [0, 1], transform: [`translateX(${from}px)`, "none"] }, MOVE);

      stage.querySelectorAll(":scope > [data-gone]").forEach((older) => older.remove());
      const copy = step.cloneNode(true) as HTMLElement;
      copy.inert = true;
      copy.ariaHidden = "true";
      copy.dataset.gone = "";
      Object.assign(copy.style, { position: "absolute", inset: `${-gone}px 0 auto`, pointerEvents: "none" });
      stage.append(copy);
      copy.querySelectorAll("[data-fade]").forEach((list, at) => list.scrollTo(0, lists[at] ?? 0));
      void copy
        .animate({ opacity: [1, 0], transform: ["none", `translateX(${-from}px)`] }, { ...MOVE, fill: "forwards" })
        .finished.catch(() => {})
        .then(() => copy.remove());
    });
  };
}
