import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { linksHost } from "../lib/host";
import { openLink } from "../lib/links";
import { siteOf, wantIcon } from "../lib/siteIcons";
import { MarkdownWeb } from "./markdownWeb";
import { inkStyle, staysOnItsLines, useSiteInk } from "./siteInk";

/** An address that is still being written is not one to ask for. */
const WRITTEN_MS = 500;
const BLOCK = "p, li, blockquote, h1, h2, h3, h4, h5, h6, dd, .li, .words, .md";

/** A link to the web, in the words of a chat: whoever wrote them. In front of it, the icon of its site, if it has one. */
export function WebLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const shows = useContext(MarkdownWeb) && siteOf(href) !== null;
  const known = useSiteInk(href);
  const ink = shows ? known : null;
  const here = useRef<HTMLAnchorElement>(null);
  // Known as it is first drawn, its room is there from the start.
  const [early] = useState(ink !== null);

  useEffect(() => {
    if (!shows) return;
    const written = setTimeout(() => wantIcon(href), WRITTEN_MS);
    return () => clearTimeout(written);
  }, [shows, href]);

  useLayoutEffect(() => {
    const link = here.current!;
    if (!ink) return link.removeAttribute("data-site");
    const draw = () => link.setAttribute("data-site", "");
    if (early || link.hasAttribute("data-site")) return draw();
    // It came as someone may be reading: one that would send a word to another line waits for the next time it is drawn.
    const block = link.closest("table") ?? link.closest(BLOCK);
    if (block && !staysOnItsLines(block, draw)) link.removeAttribute("data-site");
  }, [ink, early]);

  return (
    <a
      ref={here}
      href={href}
      // Where it goes is in the card. One with no card gets it as that is known.
      title={shows && linksHost() ? undefined : href}
      data-web={shows || undefined}
      draggable={false}
      className={className}
      style={ink ? inkStyle(ink) : undefined}
      onClick={(event) => {
        event.preventDefault();
        openLink(href, event);
      }}
    >
      {children}
    </a>
  );
}
