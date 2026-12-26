import type { ComponentProps } from "react";
import { Icon } from "../../kit/Icon";
import { Signal } from "../../kit/Signal";
import { useSessions } from "../../state/sessions";
import type { Item, Window } from "./item";
import { runsOf, type Run } from "../../lib/runs";

type RowProps = {
  item: Item & { marks?: readonly number[]; excerpt?: Run[] };
  window: Pick<Window, "Mark" | "Tile">;
  lit: boolean;
} & Omit<ComponentProps<"div">, "children">;

/** A line of the palette, always as high as ROW (geometry.ts). What answered to what is typed is said by its ink. */
export function PaletteRow({ item, window, lit, ...rest }: RowProps) {
  const { name, fact, marks, excerpt } = item;
  const said = [name, fact, excerpt?.map(({ text }) => text).join("")].filter(Boolean).join(", ");
  return (
    <div role="option" aria-selected={lit} aria-label={said} title={name} className="relative flex h-9 scroll-mt-10 scroll-mb-4 items-center gap-2.5 rounded-r2 px-2.5" {...rest}>
      <span className="grid w-5 flex-none grid-cols-[100%] place-items-center text-quiet">
        <Lead item={item} window={window} />
      </span>
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className={`truncate ${excerpt ? "max-w-2/5 flex-none text-t1" : marks ? "text-t2" : "text-t1"}`}>{marks ? <Inked runs={runsOf(name, marks)} /> : name}</span>
        {excerpt && (
          <span className="min-w-0 flex-1 truncate text-t3">
            <Inked runs={excerpt} />
          </span>
        )}
        {fact && <span className="max-w-2/5 flex-none truncate text-label text-t3">{marks ? <Inked runs={runsOf(fact, marks, name.length + 1)} /> : fact}</span>}
      </span>
      {"chat" in item.lead && !excerpt && <ChatLight id={item.lead.chat} />}
    </div>
  );
}

function Lead({ item: { lead }, window: { Mark, Tile } }: Pick<RowProps, "item" | "window">) {
  if ("chat" in lead) return <Mark id={lead.chat} size={20} />;
  if ("workspace" in lead) return <Tile workspace={lead.workspace} size={20} />;
  return <Icon name={lead.icon} />;
}

function ChatLight({ id }: { id: string }) {
  const light = useSessions((state) => state.lights[id]);
  return light && light !== "unread" ? <Signal light={light} /> : null;
}

const Inked = ({ runs }: { runs: readonly Run[] }) => runs.map(({ text, hit }, at) => (hit ? <mark key={at} className="bg-transparent text-t1">{text}</mark> : text));
