import { Popover } from "@base-ui/react/popover";
import { useState, type SubmitEvent } from "react";
import { Button } from "../../../../kit/Button";
import { CopyButton } from "../../../../kit/CopyButton";
import { Field } from "../../../../kit/Field";
import { Icon } from "../../../../kit/Icon";
import { IconButton } from "../../../../kit/IconButton";
import { POPUP } from "../../../../kit/popup";
import { inkStyle, useSiteInk } from "../../../../kit/siteInk";
import { openLink } from "../../../../lib/links";
import { useMedia } from "../../../../kit/useMedia";
import { byMouse, PHONE } from "../../../../lib/media";
import { linkTo } from "../../../../lib/pastedHtml";
import type { Links, Near } from "./links";

/** What can be done with a link of the words that are being written, over it. The keys stay in the field. */
export function LinkCard({ near, links }: { near: Near | null; links: Links }) {
  // What it was stays while it goes.
  const [last, setLast] = useState(near);
  const phone = useMedia(PHONE);
  if (near && near !== last) setLast(near);
  const shown = near ?? last;
  if (!shown) return null;
  return (
    <Popover.Root open={near !== null} onOpenChange={(open) => open || links.close()}>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={6} collisionPadding={phone ? 0 : 8} anchor={phone ? () => document.querySelector(".writer") : { getBoundingClientRect: links.place }} className={`no-drag z-40 ${phone ? "w-(--anchor-width)" : ""}`} data-docked={phone || undefined}>
          <Popover.Popup aria-label="Link" initialFocus={false} finalFocus={false} className={`${POPUP} max-w-90 [--card:var(--raised)]`} onPointerEnter={(event) => byMouse(event) && links.hold(true)} onPointerLeave={(event) => !byMouse(event) || event.currentTarget.querySelector("form") || links.hold(false)}>
            <Inside key={`${shown.link.from} ${shown.link.url}`} near={shown} links={links} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Inside({ near: { link, words }, links }: { near: Near; links: Links }) {
  const [editing, setEditing] = useState(false);
  const url = link.url!;
  const ink = useSiteInk(url);
  if (editing) return <Edit words={words} url={url} links={links} />;
  return (
    <div className="flex h-7 items-center">
      <span title={url} className="mr-1.5 flex min-w-0 items-center gap-2 pl-2 text-label text-t2">
        {ink ? <span data-site="" style={inkStyle(ink)} /> : <Icon name="link" size={15} />}
        <span className="truncate">{url.replace(/^https?:\/\/(?:www\.)?/, "").replace(/\/$/, "")}</span>
      </span>
      <IconButton
        icon="web"
        label="Open"
        onClick={(event) => {
          links.close();
          openLink(url, event);
        }}
      />
      <IconButton
        icon="edit"
        label="Edit"
        onClick={() => {
          links.hold(true);
          setEditing(true);
        }}
      />
      <CopyButton text={url} label="Copy" />
      <IconButton icon="x" label={words ? "Remove link" : "Remove"} onClick={() => links.put(words)} />
    </div>
  );
}

const whole = (url: string) => (/^(?:https?:\/\/|mailto:)/i.test(url) ? url : `https://${url}`);

function Edit({ words, url, links }: { words: string; url: string; links: Links }) {
  const [said, setSaid] = useState(words);
  const [to, setTo] = useState(url);
  const address = whole(to.trim());
  const good = URL.canParse(address) && /^mailto:|:\/\/[^/]*[^/.]/i.test(address);
  const save = (event: SubmitEvent) => {
    event.preventDefault();
    if (good) links.put(said.trim() ? linkTo(said.trim(), address) : address);
  };
  return (
    <form className="flex w-80 flex-col gap-2 p-1.5" onSubmit={save} onKeyDown={(event) => event.key === "Escape" && (event.stopPropagation(), links.leave())}>
      <Field aria-label="Text" placeholder="Text" autoFocus value={said} onChange={(event) => setSaid(event.target.value)} />
      <span className="flex gap-2">
        <Field aria-label="Address" placeholder="Address" className="flex-1" value={to} onChange={(event) => setTo(event.target.value)} />
        <Button type="submit" look="main" disabled={!good}>
          Save
        </Button>
      </span>
    </form>
  );
}
