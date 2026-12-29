import { Icon } from "../../../kit/Icon";
import { changeView } from "../../../lib/asks";
import { useThumbnail } from "../../../state/thumbnails";
import { AskBody } from "./AskBody";
import { AskCard } from "./AskCard";
import { ASK_ICONS } from "./icons";
import type { AskProps } from "./Permission";

/** A change an agent asked for, that is made only if the person says so. */
export function Change({ sessionId, block, problem, onReply, card }: AskProps & { sessionId: string }) {
  const confirm = block.confirm!;
  const { kind, title, line, body, facts, prose, keep, make } = changeView(confirm);
  return (
    <AskCard {...card} icon={ASK_ICONS[kind]} title={title} line={line} problem={problem} no={{ word: keep, act: () => onReply({ apply: false }) }} yes={{ word: make, act: () => onReply({ apply: true }) }}>
      {confirm.image ? <Picture sessionId={sessionId} path={confirm.image} /> : <AskBody kind={kind} body={body} facts={facts} prose={prose} />}
    </AskCard>
  );
}

function Picture({ sessionId, path }: { sessionId: string; path: string }) {
  const image = useThumbnail(sessionId, path);
  return (
    <span className="grid size-14 place-items-center overflow-hidden rounded-r3 bg-box text-t3 outline-1 -outline-offset-1 outline-[var(--imgline)]">
      {image ? <img src={image} alt="The new image" draggable={false} className="size-full object-contain" /> : image === null && <Icon name="image" size={18} />}
    </span>
  );
}
