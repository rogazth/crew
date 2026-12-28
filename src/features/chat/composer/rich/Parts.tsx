import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { FileIcon } from "../../../../kit/FileIcon";
import { Icon } from "../../../../kit/Icon";
import { Mention } from "../../../../kit/Mention";
import { fileOf } from "../../../../lib/paths";
import { Portrait } from "../../Portrait";
import { LinkCard } from "./LinkCard";
import type { RichField } from "./richField";
import type { Tagged } from "./tags";

/** What of the field is drawn by React: the tags, each in its place among the words, and the card of a link. */
export function Parts({ field: { places, links } }: { field: RichField }) {
  const held = useSyncExternalStore(places.hear, places.now);
  const near = useSyncExternalStore(links.hear, links.now);
  return (
    <>
      {[...held].map(([place, { key, tagged }]) => createPortal(<Tag tagged={tagged} />, place, key))}
      <LinkCard near={near} links={links} />
    </>
  );
}

function Tag({ tagged }: { tagged: Tagged }) {
  if (tagged.kind === "who") return <Mention name={tagged.name} picture={<Portrait sessionId={tagged.id} />} />;
  if (tagged.kind === "file") return <Mention name={fileOf(tagged.path)} title={tagged.path} picture={<FileIcon name={tagged.path} size={14} />} />;
  return <Mention name={tagged.name} sign="/" picture={<Icon name={tagged.kind} size={14} />} />;
}
