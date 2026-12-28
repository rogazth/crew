import { Tooltip } from "@base-ui/react/tooltip";
import { useEffect, useState } from "react";

/** How long the pointer rests on the first one. */
const REST = 400;
/** One that comes this soon after another waits for nothing. */
const WARM = 300;

/** What the arrows and Tab go through. */
const GOES = /^(Tab|Arrow|Home|End)/;

type Told = { of: HTMLElement; says: string };

/** Its menu or its card is open: that says more. */
const isOpen = (of: Element) => of.getAttribute("aria-expanded") === "true" && of.hasAttribute("aria-haspopup");

/** Its words are there to be read: some buttons have them only where there is room. */
function isWritten(of: Element): boolean {
  const words = document.createTreeWalker(of, NodeFilter.SHOW_TEXT);
  while (words.nextNode()) {
    const { parentElement: by, data } = words.currentNode as Text;
    if (data.trim() && !by!.closest("[aria-hidden]") && by!.getBoundingClientRect().width > 1) return true;
  }
  return false;
}

/**
 * What a button that is only an icon does, said under it as the pointer rests there or the keys come to it. One for the whole window: a
 * button says its own in `data-tip`, and pays nothing for it. None shows while the button's own words do. Who cannot see it has `aria-label`.
 */
export function Tip() {
  const [told, setTold] = useState<Told | null>(null);

  useEffect(() => {
    let timer = 0;
    /** What it is on, said or about to be. */
    let on: HTMLElement | null = null;
    let shown = false;
    let left = -Infinity;
    let key = "";
    /** Its words change as it is pressed (Copy, Copied), or what it opens opens. */
    const watch = new MutationObserver(() => {
      const says = on?.dataset.tip;
      if (!says || isOpen(on!)) leave();
      else if (shown) setTold((now) => now && { ...now, says });
    });

    const leave = () => {
      clearTimeout(timer);
      watch.disconnect();
      if (shown) left = performance.now();
      on = null;
      shown = false;
      setTold(null);
    };
    const tell = (of: HTMLElement, wait: number) => {
      if (of === on) return;
      const next = shown || performance.now() - left < WARM;
      clearTimeout(timer);
      watch.disconnect();
      if (isOpen(of) || isWritten(of)) return leave();
      on = of;
      const show = () => {
        if (!of.isConnected) return leave();
        shown = true;
        setTold({ of, says: of.dataset.tip! });
      };
      watch.observe(of, { attributeFilter: ["data-tip", "aria-expanded"] });
      if (next) show();
      else timer = window.setTimeout(show, wait);
    };

    const over = ({ target, pointerType, buttons }: PointerEvent) => {
      const of = (target as Element).closest<HTMLElement>("[data-tip]");
      if (of && pointerType === "mouse" && !buttons) tell(of, REST);
      else if (on) leave();
    };
    const focused = ({ target }: FocusEvent) => {
      const of = target as HTMLElement;
      // Only where the keys took it: a menu that closes gives its button the focus back, and that is not to ask what it does.
      if (GOES.test(key) && of.dataset.tip) tell(of, 0);
    };
    /** A line of a menu takes the focus as the pointer comes to it: what had it before is not what this is about. */
    const blurred = ({ target }: FocusEvent) => {
      if (target === on) leave();
    };
    const pressed = (event: KeyboardEvent) => {
      key = event.key;
      if (!GOES.test(key)) leave();
    };
    const released = () => (key = "");
    const pointed = () => {
      key = "";
      leave();
      left = -Infinity;
    };
    /** What scrolls takes the button from under its words. */
    const scrolled = ({ target }: Event) => {
      if (on && (target as Node).contains(on)) leave();
    };

    const all = { capture: true, passive: true };
    document.addEventListener("pointerover", over, all);
    document.addEventListener("focusin", focused, all);
    document.addEventListener("focusout", blurred, all);
    document.addEventListener("pointerdown", pointed, all);
    document.addEventListener("keydown", pressed, all);
    document.addEventListener("keyup", released, all);
    document.addEventListener("scroll", scrolled, all);
    document.documentElement.addEventListener("pointerleave", leave);
    window.addEventListener("blur", leave);
    return () => {
      leave();
      document.removeEventListener("pointerover", over, all);
      document.removeEventListener("focusin", focused, all);
      document.removeEventListener("focusout", blurred, all);
      document.removeEventListener("pointerdown", pointed, all);
      document.removeEventListener("keydown", pressed, all);
      document.removeEventListener("keyup", released, all);
      document.removeEventListener("scroll", scrolled, all);
      document.documentElement.removeEventListener("pointerleave", leave);
      window.removeEventListener("blur", leave);
    };
  }, []);

  if (!told) return null;
  return (
    <Tooltip.Root open>
      <Tooltip.Portal>
        <Tooltip.Positioner anchor={told.of} side="bottom" sideOffset={6} collisionPadding={8} className="pointer-events-none z-210 data-anchor-hidden:hidden">
          <Tooltip.Popup
            aria-hidden
            className="max-w-80 overflow-hidden rounded-r1 bg-ink px-2 py-1 text-mini leading-4 font-medium text-ellipsis whitespace-pre text-onink shadow-float transition-opacity duration-120 ease-out starting:opacity-0"
          >
            {told.says}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
