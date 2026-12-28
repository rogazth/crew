// eslint-disable-next-line no-restricted-syntax -- the name of a module, and no word of the window
import { PreviewCard } from "@base-ui/react/preview-card";
import { useEffect, useRef, useState } from "react";
import { openLink } from "../lib/links";
import { byMouse } from "../lib/media";
import { pageCard, type PageCard } from "../lib/pageSays";
import { inkStyle, useSiteInk } from "./siteInk";
import { POPUP } from "./popup";

/** How long the pointer, or the keys, rest on a link before its page is asked for. */
const REST = 400;
/** To go from the link to its card. */
const GRACE = 160;
const GOES = /^(Tab|Arrow|Home|End)/;
const ID = "page-over";

type Shown = { url: string; card: PageCard; place: () => DOMRect };

/** A link may go over two lines: its card is by the one that is pointed at. */
function placeOf(link: HTMLElement, y: number | null): () => DOMRect {
  const line = y === null ? 0 : [...link.getClientRects()].findIndex(({ top, bottom }) => y >= top - 2 && y <= bottom + 2);
  let last = link.getBoundingClientRect();
  return () => {
    if (link.isConnected) last = link.getClientRects()[Math.max(0, line)] ?? link.getBoundingClientRect();
    return last;
  };
}

/**
 * What the page of a link of a chat says of itself, over it, as the pointer or the keys rest there. One for the whole window. It is there once
 * all of it is: a page that says nothing has none, and where it goes is told as any link's is.
 */
export function PageOver() {
  const [shown, setShown] = useState<Shown | null>(null);
  // What it was stays while it goes.
  const [last, setLast] = useState<Shown | null>(null);
  if (shown && shown !== last) setLast(shown);
  const leave = useRef(() => {});

  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup -- it is: `close` clears both timers, and all that is listened to is let go
  useEffect(() => {
    let timer = 0;
    let going = 0;
    /** The link it is about, asked for or shown. */
    let on: HTMLElement | null = null;
    let open = false;
    let byKeys = false;
    let key = "";

    const close = () => {
      clearTimeout(timer);
      clearTimeout(going);
      going = 0;
      on?.removeAttribute("aria-describedby");
      on = null;
      if (open) setShown(null);
      open = false;
    };
    leave.current = close;
    const rest = (link: HTMLAnchorElement, y: number | null) => {
      if (link === on) return;
      close();
      on = link;
      byKeys = y === null;
      const url = link.getAttribute("href")!;
      timer = window.setTimeout(() => {
        void pageCard(url).then((card) => {
          if (on !== link || !link.isConnected || link.getAttribute("href") !== url) return;
          if (!card) return link.setAttribute("title", url);
          open = true;
          link.setAttribute("aria-describedby", ID);
          setShown({ url, card, place: placeOf(link, y) });
        });
      }, REST);
    };

    const over = (event: PointerEvent) => {
      if (!byMouse(event)) return;
      const target = event.target as Element;
      const link = target.closest<HTMLAnchorElement>("a[data-web]");
      if ((link && link === on) || (open && target.closest(`#${ID}`))) {
        clearTimeout(going);
        going = 0;
      } else if (link && !event.buttons) rest(link, event.clientY);
      else if (on && !open) close();
      else if (on && !going && !byKeys) going = window.setTimeout(close, GRACE);
    };
    const focused = ({ target }: FocusEvent) => {
      // Only where the keys took it: a press gives it the focus too, and opens it.
      if (GOES.test(key) && (target as Element).matches("a[data-web]")) rest(target as HTMLAnchorElement, null);
    };
    const blurred = ({ target }: FocusEvent) => {
      if (target === on) close();
    };
    const pressed = (event: KeyboardEvent) => {
      key = event.key;
      if (!on || /^(Shift|Control|Alt|Meta)$/.test(key)) return;
      // Under the pointer it is in nobody's way, and the key is for what has the keys.
      if (key === "Escape" && open && byKeys) {
        event.preventDefault();
        event.stopPropagation();
      }
      close();
    };
    const pointed = ({ target }: PointerEvent) => {
      key = "";
      if (!(target as Element).closest(`#${ID}`)) close();
    };
    /** What scrolls takes the link from under it. */
    const scrolled = ({ target }: Event) => {
      if (on && (target as Node).contains(on)) close();
    };

    const all = { capture: true };
    document.addEventListener("pointerover", over, all);
    document.addEventListener("focusin", focused, all);
    document.addEventListener("focusout", blurred, all);
    document.addEventListener("pointerdown", pointed, all);
    document.addEventListener("keydown", pressed, all);
    document.addEventListener("scroll", scrolled, { capture: true, passive: true });
    document.documentElement.addEventListener("pointerleave", close);
    window.addEventListener("blur", close);
    return () => {
      close();
      document.removeEventListener("pointerover", over, all);
      document.removeEventListener("focusin", focused, all);
      document.removeEventListener("focusout", blurred, all);
      document.removeEventListener("pointerdown", pointed, all);
      document.removeEventListener("keydown", pressed, all);
      document.removeEventListener("scroll", scrolled, all);
      document.documentElement.removeEventListener("pointerleave", close);
      window.removeEventListener("blur", close);
    };
  }, []);

  if (!last) return null;
  return (
    <PreviewCard.Root open={shown !== null}>
      <PreviewCard.Portal>
        <PreviewCard.Positioner anchor={{ getBoundingClientRect: last.place }} side="top" align="start" sideOffset={6} collisionPadding={8} className="no-drag z-40">
          <PreviewCard.Popup
            id={ID}
            className={`${POPUP} w-75 cursor-pointer`}
            onClick={(event) => {
              leave.current();
              openLink(last.url, event);
            }}
          >
            <Says {...last} />
          </PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
}

function Says({ url, card: { title, description, picture } }: Shown) {
  const ink = useSiteInk(url);
  return (
    <>
      {picture?.wide && <img src={picture.src} alt="" draggable={false} className="aspect-[1.91] w-full flex-none rounded-r2 object-cover" />}
      <div className="flex gap-3 p-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-mini text-t3">
            {ink && <span data-site="" style={inkStyle(ink)} />}
            {/* The link's own, and not the name the page gives itself. */}
            <span className="truncate">{new URL(url).host.replace(/^www\./, "")}</span>
          </div>
          <div className="mt-1 line-clamp-2 text-label font-medium break-words text-t1">{title}</div>
          {description && <div className="mt-0.5 line-clamp-2 text-small break-words text-t2">{description}</div>}
        </div>
        {picture && !picture.wide && <img src={picture.src} alt="" draggable={false} className="size-14 flex-none rounded-r2 object-cover" />}
      </div>
    </>
  );
}
