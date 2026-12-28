import type { ComponentProps } from "react";
import { FileIcon } from "../../kit/FileIcon";
import { Icon, type IconName } from "../../kit/Icon";
import { LeadBox } from "../../kit/LeadBox";
import { Signal } from "../../kit/Signal";
import { Thing, type ThingName } from "../../kit/Thing";
import { WorkspaceTile } from "../../kit/WorkspaceTile";
import { useSessions } from "../../state/sessions";
import { useWorkspaceLook } from "../../state/workspaceRows";
import { ROW } from "./geometry";
import type { Item, Window } from "./item";
import { runsOf, type Run } from "../../lib/runs";

type RowProps = {
  item: Item & { marks?: readonly number[]; excerpt?: Run[] };
  window: Pick<Window, "Mark">;
  lit: boolean;
} & Omit<ComponentProps<"div">, "children">;

/** A line of the palette, always as high as ROW (geometry.ts). What answered to what is typed is said by its ink. */
export function PaletteRow({ item, window, lit, ...rest }: RowProps) {
  const { name, fact, marks, excerpt } = item;
  const said = [name, fact, excerpt?.map(({ text }) => text).join("")].filter(Boolean).join(", ");
  return (
    <div
      role="option"
      aria-selected={lit}
      aria-label={said}
      title={name}
      // The line over a row goes while it or the one before is lit.
      style={{ height: ROW }}
      className="group/row relative flex scroll-mt-10 scroll-mb-4 gap-2.5 rounded-r2 px-2 [[aria-selected=true]+&>span:last-child]:shadow-none"
      {...rest}
    >
      <LeadBox>
        <Lead item={item} window={window} />
      </LeadBox>
      {/* The line starts where the names do. */}
      <span className="flex min-w-0 flex-1 items-center gap-4 shadow-[0_-1px_var(--line)] group-first-of-type/row:shadow-none group-aria-selected/row:shadow-none">
        <span className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className={`truncate font-medium ${excerpt ? "max-w-2/5 flex-none text-t1" : marks ? "text-t2" : "text-t1"}`}>{marks ? <Inked runs={runsOf(name, marks)} /> : name}</span>
          {excerpt && (
            <span className="min-w-0 flex-1 truncate text-t3">
              <Inked runs={excerpt} />
            </span>
          )}
        </span>
        {fact && <span className="max-w-2/5 flex-none truncate text-label text-t3">{marks ? <Inked runs={runsOf(fact, marks, name.length + 1)} /> : fact}</span>}
        {"chat" in item.lead && !excerpt && <ChatLight id={item.lead.chat} />}
      </span>
    </div>
  );
}

/** The places and what is in them have a picture of their own. */
const THINGS: Partial<Record<IconName, ThingName>> = { library: "library", routines: "routines", services: "services", web: "browser", command: "terminal" };

function Lead({ item: { lead }, window: { Mark } }: Pick<RowProps, "item" | "window">) {
  if ("chat" in lead) return <Mark id={lead.chat} size={18} />;
  if ("workspace" in lead) return <Place id={lead.workspace} />;
  if ("file" in lead) return <FileIcon name={lead.file} />;
  const thing = THINGS[lead.icon];
  return thing ? <Thing name={thing} size={18} /> : <Icon name={lead.icon} />;
}

function Place({ id }: { id: string }) {
  const workspace = useWorkspaceLook(id);
  return workspace && <WorkspaceTile workspace={workspace} size={18} />;
}

function ChatLight({ id }: { id: string }) {
  const light = useSessions((state) => state.lights[id]);
  return light && light !== "unread" ? <Signal light={light} /> : null;
}

const Inked = ({ runs }: { runs: readonly Run[] }) => runs.map(({ text, hit }, at) => (hit ? <mark key={at} className="bg-transparent text-t1">{text}</mark> : text));
