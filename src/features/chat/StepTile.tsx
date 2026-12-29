import { FileIcon } from "../../kit/FileIcon";
import { Icon, type IconName } from "../../kit/Icon";
import { Logo } from "../../kit/Logo";
import { Thing } from "../../kit/Thing";
import { envOfSession } from "../../lib/client/registry";
import { isRun, type Mark } from "../../lib/work";
import { keeperOf, useConnectors } from "../../state/connectors";
import { logoOf } from "./composer/apps";
import { Swap } from "./Swap";

const ICONS: Partial<Record<Mark["of"], IconName>> = { search: "search", plan: "tasks", thought: "thought", note: "message" };

/** What a step went to or used, in a small tile. The next one takes its place in it. */
export function StepTile({ sessionId, mark }: { sessionId: string; mark: Mark }) {
  return (
    <span aria-hidden className="step-tile">
      <Swap id={JSON.stringify(mark)}>
        <Picture sessionId={sessionId} mark={mark} />
      </Swap>
    </span>
  );
}

function Picture({ sessionId, mark }: { sessionId: string; mark: Mark }) {
  if (mark.of === "file") return <FileIcon name={"name" in mark ? mark.name : ""} size={14} />;
  if (mark.of === "app") return <AppLogo sessionId={sessionId} name={"name" in mark ? mark.name : ""} />;
  if (isRun(mark.of)) return <Thing name="terminal" size={16} />;
  if (mark.of === "page" || mark.of === "web" || mark.of === "browser") return <Thing name="browser" size={16} />;
  return <Icon name={ICONS[mark.of] ?? "tool"} size={14} />;
}

const plain = (name: string) => name.toLowerCase().replace(/[^a-z\d]/g, "");

/** The logo it has among the accounts that are connected, or the one that comes with Crew. */
function AppLogo({ sessionId, name }: { sessionId: string; name: string }) {
  const logo = useConnectors((state) => state[keeperOf(envOfSession(sessionId))]?.list.find(({ connector }) => plain(connector) === plain(name))?.logo ?? null);
  return <Logo name={name} image={logoOf({ connector: name, logo })} size={14} />;
}
