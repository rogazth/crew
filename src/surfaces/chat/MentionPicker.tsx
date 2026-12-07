import { BotAvatar } from "../../chrome/BotAvatar";
import { FileTypeIcon } from "../../chrome/FileTypeIcon";
import { ProviderIcon } from "../../chrome/ProviderIcon";
import { AppWindowIcon, ChevronRightIcon, FileIcon, GitBranchIcon, GlobeIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { TreeMention } from "../../lib/agentMentions";
import { siteHost, siteIconUrl } from "../../lib/siteIcons";
import type { TabMention } from "../../lib/tabMentions";
import { useNow } from "../../hooks/useNow";
import { elapsed } from "../../lib/time";
import type { ProjectFile, Session } from "../../lib/types";
import { pickerStyle } from "./usePickerAnchor";

type Props = {
  results: ProjectFile[];
  active: number;
  onHover: (index: number) => void;
  onPick: (file: ProjectFile) => void;
  /** Where its trigger sits, from the well's left edge. */
  left?: number | null;
};

/** Sits above the well while an `@` is being typed. The keyboard lives in the composer. */
export function MentionPicker({ results, active, onHover, onPick, left }: Props) {
  return (
    <div role="listbox" aria-label="Files" className="crew-popover crew-picker" style={pickerStyle(left)}>
      {results.length === 0 ? (
        <p className="px-2 py-2 text-[12px] leading-4 text-text-muted">No matching files</p>
      ) : (
        results.map((file, index) => {
          const dir = file.relative.slice(0, -file.name.length);
          return (
            <button
              key={file.path}
              type="button"
              role="option"
              aria-selected={index === active}
              onMouseEnter={() => onHover(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPick(file)}
              className={`flex h-8 w-full items-center gap-2 px-2 text-left text-[13px] ${index === active ? "bg-hover" : ""}`}
            >
              <FileTypeIcon name={file.name} className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate">
                <span>{file.name}</span>
                {dir && <span className="ml-2 text-text-muted">{dir.replace(/\/$/, "")}</span>}
              </span>
            </button>
          );
        })
      )}
    </div>
  );
}

/** A row under the agents before anything is typed, which turns the same `@` into a search of one kind alone. */
export type MoreRow = "files" | "trees" | "tabs";

const MORE: Record<MoreRow, { label: string; icon: ReactNode }> = {
  files: { label: "Files", icon: <FileIcon className="size-3.5 text-icon" aria-hidden /> },
  trees: { label: "Worktrees", icon: <GitBranchIcon className="size-3.5 text-icon" aria-hidden /> },
  tabs: { label: "Browser tabs", icon: <AppWindowIcon className="size-3.5 text-icon" aria-hidden /> },
};

type AgentProps = {
  results: Session[];
  /** The repo's worktrees that match what is typed, after the agents. */
  trees?: TreeMention[];
  /** The user's browser tabs that match what is typed, after the worktrees. */
  tabs?: TabMention[];
  /** The files that match what is typed, after the tabs. */
  files?: ProjectFile[];
  /** The rows into one kind alone, in order, before anything is typed. */
  more?: readonly MoreRow[];
  active: number;
  onHover: (index: number) => void;
  onPick: (target: Session | TreeMention | TabMention) => void;
  onPickFile: (file: ProjectFile) => void;
  onMore?: (row: MoreRow) => void;
  left?: number | null;
};

/** A page's favicon, or a globe for one with no site yet. */
export function TabIcon({ url }: { url: string }) {
  const host = siteHost(url);
  if (!host) return <GlobeIcon className="size-3.5 text-icon" aria-hidden />;
  return <img src={siteIconUrl(host)} alt="" className="size-3.5 shrink-0 rounded-[3px] object-contain" />;
}

const ROW = "flex h-8 w-full items-center gap-1.5 px-2 text-left text-[13px]";

/**
 * The `@` menu: the workspace's bots and sessions with rows into the files alone, the worktrees alone and the
 * browser tabs alone; once something is typed, the agents, worktrees, tabs and files that match it, and nothing
 * else. The icon says what each is; an agent's right edge says how it is now, or when it last moved, and a tab's
 * its site.
 */
export function AgentPicker({ results, trees = [], tabs = [], files = [], more = [], active, onHover, onPick, onPickFile, onMore, left }: AgentProps) {
  const now = useNow(60_000);
  const treesAt = results.length;
  const tabsAt = treesAt + trees.length;
  const filesAt = tabsAt + tabs.length;
  const moreAt = filesAt + files.length;
  const row = (index: number, key: string, onClick: () => void, icon: ReactNode, name: ReactNode, aside?: ReactNode) => (
    <button
      key={key}
      type="button"
      role="option"
      aria-selected={index === active}
      onMouseEnter={() => onHover(index)}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`${ROW} ${index === active ? "bg-hover" : ""}`}
    >
      <span className="flex size-4 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0 truncate">{name}</span>
      {aside && <span className="ml-auto flex shrink-0 items-center pl-2 text-[12px] text-text-muted">{aside}</span>}
    </button>
  );
  return (
    <div role="listbox" aria-label="Mentions" className="crew-popover crew-picker" style={pickerStyle(left)}>
      {results.map((agent, index) =>
        row(
          index,
          agent.id,
          () => onPick(agent),
          agent.kind === "bot" ? (
            <BotAvatar seed={agent.id} bare className="size-4" />
          ) : (
            <ProviderIcon provider={agent.provider} className="size-3.5" />
          ),
          agent.name,
          agent.status !== "idle" ? agent.status.replace(/-/g, " ") : elapsed(agent.updatedAt, now),
        ),
      )}
      {trees.map((tree, index) =>
        row(
          treesAt + index,
          tree.path,
          () => onPick(tree),
          <GitBranchIcon className="size-3.5 text-icon" aria-hidden />,
          tree.name,
        ),
      )}
      {tabs.map((tab, index) =>
        row(tabsAt + index, tab.id, () => onPick(tab), <TabIcon url={tab.url} />, tab.name, siteHost(tab.url) || undefined),
      )}
      {files.map((file, index) => {
        const dir = file.relative.slice(0, -file.name.length).replace(/\/$/, "");
        return row(
          filesAt + index,
          file.path,
          () => onPickFile(file),
          <FileTypeIcon name={file.name} className="size-3.5" />,
          <>
            {file.name}
            {dir && <span className="ml-2 text-text-muted">{dir}</span>}
          </>,
        );
      })}
      {more.length > 0 && moreAt > 0 && <div role="separator" className="mx-2 my-1 h-px bg-hairline" />}
      {more.map((kind, index) =>
        row(moreAt + index, kind, () => onMore?.(kind), MORE[kind].icon, MORE[kind].label, <ChevronRightIcon className="size-3.5" aria-hidden />),
      )}
    </div>
  );
}

type TreeProps = {
  results: TreeMention[];
  active: number;
  onHover: (index: number) => void;
  onPick: (tree: TreeMention) => void;
  left?: number | null;
};

/** The `@` menu's Worktrees row, gone into: the repo's worktrees alone. */
export function TreePicker({ results, active, onHover, onPick, left }: TreeProps) {
  return (
    <div role="listbox" aria-label="Worktree mentions" className="crew-popover crew-picker" style={pickerStyle(left)}>
      {results.length === 0 ? (
        <p className="px-2 py-2 text-[12px] leading-4 text-text-muted">No matching worktrees</p>
      ) : (
        results.map((tree, index) => (
          <button
            key={tree.path}
            type="button"
            role="option"
            aria-selected={index === active}
            onMouseEnter={() => onHover(index)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPick(tree)}
            className={`${ROW} ${index === active ? "bg-hover" : ""}`}
          >
            <span className="flex size-4 shrink-0 items-center justify-center">
              <GitBranchIcon className="size-3.5 text-icon" aria-hidden />
            </span>
            <span className="min-w-0 truncate">{tree.name}</span>
          </button>
        ))
      )}
    </div>
  );
}

type TabProps = {
  results: TabMention[];
  active: number;
  onHover: (index: number) => void;
  onPick: (tab: TabMention) => void;
  left?: number | null;
};

/** The `@` menu's Browser tabs row, gone into: the tabs of the user's browser alone, each with its site. */
export function TabPicker({ results, active, onHover, onPick, left }: TabProps) {
  return (
    <div role="listbox" aria-label="Tab mentions" className="crew-popover crew-picker" style={pickerStyle(left)}>
      {results.length === 0 ? (
        <p className="px-2 py-2 text-[12px] leading-4 text-text-muted">No matching tabs</p>
      ) : (
        results.map((tab, index) => (
          <button
            key={tab.id}
            type="button"
            role="option"
            aria-selected={index === active}
            onMouseEnter={() => onHover(index)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPick(tab)}
            className={`${ROW} ${index === active ? "bg-hover" : ""}`}
          >
            <span className="flex size-4 shrink-0 items-center justify-center">
              <TabIcon url={tab.url} />
            </span>
            <span className="min-w-0 truncate">{tab.name}</span>
            {siteHost(tab.url) && <span className="ml-auto shrink-0 pl-2 text-[12px] text-text-muted">{siteHost(tab.url)}</span>}
          </button>
        ))
      )}
    </div>
  );
}
