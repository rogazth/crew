import { BotIcon, FolderPlusIcon, GlobeIcon, HouseIcon } from "lucide-react";
import type { AttachedFile } from "../lib/blocks";
import type { AgentChoice } from "../lib/providers";
import { Fact, StarterCard as WayCard } from "./chat/SessionIntro";
import { StartScreen, type Asked } from "./WorkspaceStart";

type Props = {
  /** Home's own workspace: what is being written here is kept under it. */
  workspaceId: string;
  /** No project is open yet: the page greets a new user and shows the way in. */
  firstRun: boolean;
  /** Home's own folder, inside Crew's workspaces like any other: what `@` lists. */
  cwd: string | null;
  /** A new session in home, with `text` as its first message, in what the chips say. */
  onAsk: (text: string, choice: AgentChoice, files: AttachedFile[], envId: string) => Asked;
  onPickMachine: (envId: string) => void;
  onOpenTerminal: (envId: string) => void;
  onOpenFolder: () => void;
  onNewBot: () => void;
  onOpenBrowser: () => void;
};

/**
 * Home with no tab open, laid out like a new session's first screen: a
 * composer in the middle of the page. What is sent starts a session in Home's
 * own folder with that message, in the model, effort and access the chips say; the
 * tab it opens is the session's, chat or terminal as Settings say. The chips
 * open on the last pick, and a pick here becomes it.
 */
export function HomeStart({ workspaceId, firstRun, cwd, onAsk, onPickMachine, onOpenTerminal, onOpenFolder, onNewBot, onOpenBrowser }: Props) {
  return (
    <StartScreen
      workspaceId={workspaceId}
      cwd={cwd}
      rememberPick
      title={firstRun ? "Welcome to Crew" : "What are we working on?"}
      facts={
        <Fact icon={HouseIcon} title="Runs in Home’s own folder">
          Home
        </Fact>
      }
      ways={
        <>
          <WayCard icon={FolderPlusIcon} title="New workspace" hint="Its repositories, worktrees and services" onClick={onOpenFolder} />
          <WayCard icon={BotIcon} title={firstRun ? "Meet your first bot" : "Make a bot"} hint="A named agent with its own history" onClick={onNewBot} />
          <WayCard icon={GlobeIcon} title="Open a browser tab" hint="Let agents browse, fill forms and capture pages" onClick={onOpenBrowser} />
        </>
      }
      onPickMachine={onPickMachine}
      onOpenTerminal={onOpenTerminal}
      onAsk={onAsk}
    />
  );
}
