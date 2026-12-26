import { Menu } from "@base-ui/react/menu";
import { Button } from "../../kit/Button";
import { Glide } from "../../kit/Glide";
import { Icon } from "../../kit/Icon";
import { MenuPopup } from "../../kit/Menu";
import { ITEM, LIST } from "../../kit/popup";
import { BotFace } from "../../state/BotFace";
import { narrowLibrary, useLibraryViews, useWorkspaceLibrary, viewOf } from "../../state/workspaceLibrary";

/** The files of one of those there are files from. */
export function Sources({ workspaceId }: { workspaceId: string }) {
  const sources = useWorkspaceLibrary((state) => state[workspaceId]?.sources);
  const from = useLibraryViews((state) => viewOf(state, workspaceId).from);
  if (!sources || (sources.length < 2 && from === null)) return null;
  const chosen = sources.find((source) => source.id === from);
  const options = [{ id: "", name: "Anyone", bot: false }, ...sources];
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger render={<Button small look="quiet" aria-label={`From ${chosen?.name ?? "anyone"}`} className="h-8 max-w-48 min-w-0" />}>
        <span className="min-w-0 truncate">{from === null ? "Anyone" : (chosen?.name ?? "Anyone")}</span>
        <Icon name="chevron-down" size={14} className="flex-none text-t3" />
      </Menu.Trigger>
      <MenuPopup align="end" className="min-w-48">
        <Glide />
        <Menu.RadioGroup aria-label="From" value={from ?? ""} onValueChange={(next: string) => narrowLibrary(workspaceId, { from: next || null })} className={LIST}>
          {options.map((source) => (
            <Menu.RadioItem key={source.id} value={source.id} closeOnClick className={ITEM}>
              <span className="grid w-5 flex-none place-items-center text-t3">{source.bot ? <BotFace sessionId={source.id} size={16} /> : source.id && source.id !== "you" && <Icon name="message" size={15} />}</span>
              <span className="min-w-0 flex-1 truncate">{source.name}</span>
              <span className="w-4 flex-none">
                <Menu.RadioItemIndicator>
                  <Icon name="check" size={15} />
                </Menu.RadioItemIndicator>
              </span>
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
      </MenuPopup>
    </Menu.Root>
  );
}
