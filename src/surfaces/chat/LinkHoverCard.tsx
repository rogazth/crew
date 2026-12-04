import { PreviewCard } from "@base-ui/react/preview-card";
import { ArrowUpRightIcon } from "lucide-react";
import { useEffect, useState, type ReactElement } from "react";
import { POPOVER } from "../../chrome/kit";
import { openLink } from "../../lib/external";
import { addressOf, cachedLinkPreview, landedHost, loadLinkPreview, type LoadedPreview } from "../../lib/linkPreview";
import { SiteIcon } from "./SiteIcon";

/** How long a pointer rests on a link before its card opens: past a pass across the text, short of a wait. */
export const OPEN_DELAY_MS = 500;
/** How long an open card waits for the page's own words before it shows the address alone. */
export const PREVIEW_WAIT_MS = 1200;

/**
 * The words a link's card shows, asked as soon as `prefetch` is called (the pointer
 * arriving), and whether the card should be open: while `hovering`, once the words
 * are in or have taken too long. What it first showed is held while it is open, so
 * it never jumps in size under the pointer.
 */
function useLinkCard(href: string, hovering: boolean, { ask = false }: { ask?: boolean } = {}) {
  const [preview, setPreview] = useState<{ href: string; value: LoadedPreview | undefined }>(() => ({ href, value: cachedLinkPreview(href) }));
  const [waited, setWaited] = useState(false);
  const [shown, setShown] = useState<LoadedPreview | undefined>(undefined);
  // Another link (the composer's card follows the pointer from one to the next) starts over.
  if (preview.href !== href) setPreview({ href, value: cachedLinkPreview(href) });
  const value = preview.href === href ? preview.value : cachedLinkPreview(href);

  // The same link drawn twice shares one answer: a copy another hover already fetched shows at once.
  const prefetch = () => {
    const known = cachedLinkPreview(href);
    if (known !== undefined) setPreview({ href, value: known });
    else void loadLinkPreview(href).then((loaded) => setPreview((now) => (now.href === href ? { href, value: loaded } : now)));
  };
  // `ask`: no trigger tells it the pointer arrived, so hovering is the moment to ask.
  useEffect(() => {
    if (!ask || !hovering) return;
    let live = true;
    void loadLinkPreview(href).then((loaded) => live && setPreview((now) => (now.href === href ? { href, value: loaded } : now)));
    return () => {
      live = false;
    };
  }, [ask, hovering, href]);
  useEffect(() => {
    if (!hovering || value !== undefined) return;
    const wait = setTimeout(() => setWaited(true), PREVIEW_WAIT_MS);
    return () => clearTimeout(wait);
  }, [hovering, value]);
  if (!hovering && waited) setWaited(false);

  const open = hovering && (value !== undefined || waited);
  // React's "adjust state while rendering": the card keeps its first face until it closes.
  if (open && shown === undefined) setShown(value ?? null);
  else if (!open && shown !== undefined) setShown(undefined);
  const content = shown !== undefined ? shown : (value ?? null);
  return { open, content, prefetch };
}

/** The card's popup, by whatever it hangs from. */
function CardPopup({ href, content, hint, onOpen, onPointer }: { href: string; content: LoadedPreview; hint: string | undefined; onOpen: (event: React.MouseEvent) => void; onPointer?: ((inside: boolean) => void) | undefined }) {
  return (
    <PreviewCard.Popup
      className={`max-w-[min(300px,calc(100vw-16px))] overflow-hidden ${POPOVER}`}
      {...(onPointer ? { onMouseEnter: () => onPointer(true), onMouseLeave: () => onPointer(false) } : {})}
    >
      <LinkPreviewCard href={href} preview={content} {...(hint ? { hint } : {})} onOpen={onOpen} />
    </PreviewCard.Popup>
  );
}

/**
 * A web link's card on hover: the page's picture, title and a few lines of what it says,
 * over the link's own address, the way chat apps unfurl a link. A page that says nothing
 * still gets the address, which is where the link goes (what the old tooltip showed).
 * The card opens like the link does.
 */
export function LinkHoverCard({ href, hint, children }: { href: string; hint?: string; children: ReactElement }) {
  const [hovering, setHovering] = useState(false);
  const { open, content, prefetch } = useLinkCard(href, hovering);
  return (
    <PreviewCard.Root
      open={open}
      onOpenChange={(next) => {
        setHovering(next);
        if (next) prefetch();
      }}
    >
      <PreviewCard.Trigger
        delay={OPEN_DELAY_MS}
        closeDelay={150}
        render={children}
        // Asked as soon as the pointer arrives, so the words are there by the time the card opens.
        onMouseEnter={prefetch}
        onFocus={prefetch}
        // The card may still be waiting on its words: leaving cancels it either way.
        onMouseLeave={() => setHovering(false)}
        onBlur={() => setHovering(false)}
      />
      <PreviewCard.Portal>
        <PreviewCard.Positioner side="top" sideOffset={6} collisionPadding={8} className="z-50">
          <CardPopup
            href={href}
            content={content}
            hint={hint}
            onOpen={(event) => {
              setHovering(false);
              openLink(href, event);
            }}
          />
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
}

/**
 * The same card for a link that is not an element of React's (a link in the composer's text):
 * it hangs from `anchor` while `hovering`, and tells `onPointer` when the pointer is on it,
 * so whoever tracks the link can keep it open while the pointer travels to it.
 */
export function AnchoredLinkCard({
  href,
  anchor,
  hovering,
  hint,
  onPointer,
  onOpened,
}: {
  href: string;
  anchor: Element;
  hovering: boolean;
  hint?: string;
  onPointer: (inside: boolean) => void;
  onOpened: () => void;
}) {
  const { open, content } = useLinkCard(href, hovering, { ask: true });
  return (
    <PreviewCard.Root open={open}>
      <PreviewCard.Portal>
        <PreviewCard.Positioner anchor={anchor} side="top" sideOffset={6} collisionPadding={8} className="z-50">
          <CardPopup
            href={href}
            content={content}
            hint={hint}
            onPointer={onPointer}
            onOpen={(event) => {
              onOpened();
              openLink(href, event);
            }}
          />
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
}

/**
 * The card's face. The address is always the link's own: a page a redirect lands on is only
 * ever a "via" line, so a link cannot pass itself off as another site.
 */
export function LinkPreviewCard({
  href,
  preview,
  hint,
  onOpen,
}: {
  href: string;
  preview: LoadedPreview;
  /** How to open it elsewhere, when a click opens it in Crew. */
  hint?: string;
  onOpen: (event: React.MouseEvent) => void;
}) {
  const { host, path } = addressOf(href);
  const via = preview ? landedHost(href, preview.url) : null;
  const words = preview && (preview.title || preview.description);
  return (
    <a
      href={href}
      data-link-card
      // A page with words or a picture is a card of its own width; the address alone hugs its line.
      className={`group block ${preview ? "w-[300px] max-w-full" : ""} text-text no-underline outline-none focus-visible:ring-2 focus-visible:ring-focus/50`}
      onClick={(event) => {
        event.preventDefault();
        onOpen(event);
      }}
    >
      {preview?.image ? (
        <div className="aspect-[1.91] w-full overflow-hidden border-b border-hairline bg-fill">
          <img src={preview.image} alt="" draggable={false} className="size-full object-cover" />
        </div>
      ) : null}
      <div className={words ? "px-3.5 pt-3 pb-3" : "px-3 py-2.5"}>
        {preview?.title ? (
          <div dir="auto" className="line-clamp-2 text-[13.5px] leading-[19px] font-semibold break-words">
            {preview.title}
          </div>
        ) : null}
        {preview?.description ? (
          <div dir="auto" className={`${preview.title ? "mt-1 " : ""}line-clamp-3 text-[12.5px] leading-[18px] break-words text-text-muted`}>
            {preview.description}
          </div>
        ) : null}
        <div className={`${words ? "mt-2.5 " : ""}flex items-center gap-1.5 text-[12px] leading-4`}>
          <SiteIcon url={href} globe />
          <span dir="ltr" className="min-w-0 flex-1 truncate [unicode-bidi:isolate]">
            <span className="text-text">{host}</span>
            {path ? <span className="text-text-muted">{path}</span> : null}
          </span>
          <ArrowUpRightIcon
            aria-hidden
            className="size-3.5 shrink-0 text-text-muted transition-colors group-hover:text-text"
          />
        </div>
        {via ? (
          <div dir="ltr" className="mt-0.5 truncate pl-5 text-[11.5px] leading-4 text-text-muted [unicode-bidi:isolate]">
            via {via}
          </div>
        ) : null}
        {hint ? <div className="mt-1.5 text-[11.5px] leading-4 text-text-muted">{hint}</div> : null}
      </div>
    </a>
  );
}
