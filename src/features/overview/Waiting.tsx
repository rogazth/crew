import { useNear } from "../../kit/useNear";
import { Ask, type ChatMark } from "./Ask";
import { Rows } from "./Card";

/** Everything that waits for the person, what has waited the longest first. */
export function Waiting({ ids, ...rest }: { ids: readonly string[]; workspaceId: string; Mark: ChatMark; onGone: (from: HTMLElement) => void }) {
  return (
    <Rows label="Waiting for you">
      {ids.map((id) => (
        <Near key={id} id={id} {...rest} />
      ))}
    </Rows>
  );
}

/** What it asks is read from its machine: not that of those far down the list. */
function Near({ id, ...rest }: { id: string; workspaceId: string; Mark: ChatMark; onGone: (from: HTMLElement) => void }) {
  const [near, ref] = useNear();
  return (
    <div role="presentation" ref={ref} className="h-14 flex-none">
      {near && <Ask id={id} {...rest} />}
    </div>
  );
}
