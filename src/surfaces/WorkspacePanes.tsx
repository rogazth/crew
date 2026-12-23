import { useMemo, type ReactNode } from 'react';
import { TurnChats } from './TurnChats';
import { Browsers } from './Browsers';
import { DiffsPool } from './DiffsPool';
import { ChatContext, type ChatActions } from './chat/context';
import { Surface, type ProcessTabOf } from './Surface';
import { Terminals } from './Terminals';
import { sessionFolder } from '../lib/worktrees';
import type { Confirm } from '../chrome/ConfirmDialog';
import type { Process } from '../lib/processes';
import type { ProviderId } from '../lib/providers';
import type { BrowserTabPatch, Pane } from '../lib/tabs';
import type { ProjectFile, Session, Tab, Workspace } from '../lib/types';
import { homeEnvOf, homeFor, LOCAL, machineOfSession, workspaceOn } from '../lib/client/registry';
import { envOfTab } from '../lib/tabMachine';
import { homePath, resolvePath } from '../lib/terminalPaths';
import { tabMentions, type TabMention } from '../lib/tabMentions';

/**
 * A pane with where it runs resolved to a directory: where its session runs,
 * else the workspace folder; and the machine that directory is on.
 */
export type MountedPane = Pane & { cwd: string; envId: string };

type Props = {
  tab: Tab | null;
  /** The strip on screen: the pages in it are what a chat's `@` names and a tab's chip opens. */
  strip: readonly Tab[];
  /** Its tabs closed this run, newest first: a chip naming one opens it again. */
  closedStrip: readonly Tab[];
  /** Brings a page to the front: open, closed this run, or from its saved stack (`saved`). */
  onOpenPage: (tabId: string, saved?: { url: string; title: string }) => void;
  /** What the pane shows with no tab open. */
  empty?: ReactNode;
  panes: Pane[];
  workspaces: Workspace[];
  sessions: Session[];
  /** Where a worktree's work runs: there while git lists it, else the workspace folder. */
  placeOf: (worktree: string | null, workspace: Workspace, envId: string) => string;
  cwd: string | null;
  hasWorkspace: boolean;
  onCreateWorkspace: () => void;
  onOpenFile: (file: ProjectFile) => void;
  /** Shows an absolute folder in the explorer, opened. */
  onOpenFolder: (path: string) => void;
  /** An HTML or SVG file rendered in a page tab. */
  onOpenFileInBrowser: (file: { path: string; relative: string }) => void;
  onOpenSession: (sessionId: string) => void;
  onPatchBrowser: (workspaceId: string, tabId: string, patch: BrowserTabPatch) => void;
  /** A terminal tab's typed command was written: forget it. */
  onClearTerminalInput?: (workspaceId: string, tabId: string) => void;
  onOpenBrowserTab: (workspaceId: string, tab: Tab, opts: { opener: string; background: boolean }) => void;
  /** An agent needs this tab in that strip: add it behind the one on screen. */
  onAdoptBrowserTab: (context: string, tab: Tab) => void;
  /** An agent is done with a tab it opened in that strip. False when it is not there. */
  onCloseBrowserTab: (context: string, tabId: string) => boolean;
  files: ProjectFile[];
  onOpenHistory: (url: string) => void;
  onConfirm: (confirm: Confirm) => void;
  renderProcess: (tab: ProcessTabOf) => ReactNode;
  /** What a blank tab shows. Each stays mounted while it is open, so what was typed in it survives a switch away. */
  renderBlank: (pane: MountedPane) => ReactNode;
  /** The workspace's commands: a chat lists the runs its session started. */
  processes: readonly Process[];
  onOpenProcessRun: (process: Process, worktree: string | null) => void;
  onOpenConnectors: (sessionId: string) => void;
  onOpenUsage: () => void;
  /** The provider's own login, run in a terminal tab. */
  onOpenLogin: (sessionId: string, provider: string, command: string[]) => void;
  /** The start screen with this provider picked, in that worktree. */
  onStartSession: (provider: ProviderId, worktree: string | null) => void;
  /** Settings' Providers page on that machine, at this provider's row. */
  onOpenProvider: (provider: ProviderId, envId: string) => void;
};

/** Active surface plus the mounted turn chat, terminal and page overlays, of every workspace. */
export function WorkspacePanes({
  tab,
  strip,
  closedStrip,
  onOpenPage,
  empty,
  panes,
  workspaces,
  sessions,
  placeOf,
  cwd,
  hasWorkspace,
  onCreateWorkspace,
  onOpenFile,
  onOpenFolder,
  onOpenFileInBrowser,
  onOpenSession,
  onPatchBrowser,
  onClearTerminalInput,
  onOpenBrowserTab,
  onAdoptBrowserTab,
  onCloseBrowserTab,
  files,
  onOpenHistory,
  onConfirm,
  renderProcess,
  renderBlank,
  processes,
  onOpenProcessRun,
  onOpenConnectors,
  onOpenUsage,
  onOpenLogin,
  onStartSession,
  onOpenProvider,
}: Props) {
  // Keyed on where each session runs, not on the sessions: a status change
  // must not hand every mounted pane a fresh object.
  const placement = sessions
    .flatMap((s) => {
      const workspace = workspaces.find((w) => w.id === s.workspaceId);
      if (!workspace) return [];
      const env = machineOfSession(s.id) ?? homeEnvOf(workspace.id);
      const on = workspaceOn(workspace.id, env) ?? workspace;
      return [`${s.id}\t${sessionFolder(s, placeOf(s.worktree, on, env), on)}`];
    })
    .join('\n');
  // The machine of each pane, as one string: the registry says it, and is not a value React sees change.
  const machines = panes.map((pane) => envOfTab(pane.tab, pane.workspaceId)).join('\n');
  const mounted = useMemo(() => {
    const envs = machines.split('\n');
    const where = new Map(placement.split('\n').map((line) => line.split('\t') as [string, string]));
    return panes.flatMap((pane, at) => {
      const row = workspaces.find((w) => w.id === pane.workspaceId);
      if (!row) return [];
      const envId = envs[at]!;
      const workspace = workspaceOn(row.id, envId) ?? row;
      const tab = pane.tab;
      const cwd =
        tab.kind === 'session'
          ? (where.get(tab.sessionId) ?? workspace.path)
          : (tab.kind === 'stub' || tab.kind === 'blank') && tab.worktree !== undefined
            ? placeOf(tab.worktree, workspace, envId)
            : placeOf(null, workspace, envId);
      return [{ ...pane, cwd, envId }];
    });
  }, [machines, panes, placement, placeOf, workspaces]);

  // A page's title changes as it loads: the list is made again only when what it says changed.
  const pagesKey = JSON.stringify(tabMentions(strip));
  const browserTabs = useMemo<TabMention[]>(() => JSON.parse(pagesKey) as TabMention[], [pagesKey]);
  const closedKey = JSON.stringify(tabMentions(closedStrip));
  const closedTabs = useMemo<TabMention[]>(() => JSON.parse(closedKey) as TabMention[], [closedKey]);

  const shown = panes.find((pane) => pane.visible);
  const envId = shown ? envOfTab(shown.tab, shown.workspaceId) : LOCAL;

  // Bound to the workspace on screen, which is the only one a click can come
  // from: the panes behind it are hidden, so nothing there can reach these.
  const chat = useMemo<ChatActions>(
    () => ({
      openPath: (path) => {
        if (!cwd) return;
        // `~` is the home of the machine the chat runs on, which may not be this Mac.
        const absolute = resolvePath(path, cwd, homeFor(envId) ?? homePath());
        const relative = absolute.startsWith(`${cwd}/`) ? absolute.slice(cwd.length + 1) : absolute;
        // An HTML file the chat names is one it built to be seen: it opens rendered.
        if (/\.html?$/i.test(absolute)) onOpenFileInBrowser({ path: absolute, relative });
        else onOpenFile({ path: absolute, relative, name: relative.split('/').pop() ?? relative });
      },
      openFolder: (path) => {
        if (!cwd) return;
        onOpenFolder(resolvePath(path, cwd, homeFor(envId) ?? homePath()).replace(/\/+$/, ''));
      },
      resolvePath: (path) => {
        if (!cwd) return null;
        const home = homeFor(envId) ?? homePath();
        if (path.startsWith("~/") && !home) return null;
        return resolvePath(path, cwd, home);
      },
      openSession: onOpenSession,
      openAgent: onOpenSession,
      browserTabs,
      closedTabs,
      openTab: onOpenPage,
      files,
      processes,
      openProcessRun: onOpenProcessRun,
      openConnectors: onOpenConnectors,
      openUsage: onOpenUsage,
      openLogin: onOpenLogin,
      confirm: onConfirm,
      startSession: onStartSession,
      openProvider: onOpenProvider,
    }),
    [cwd, envId, onOpenFile, onOpenFileInBrowser, onOpenFolder, onOpenSession, browserTabs, closedTabs, onOpenPage, files, processes, onOpenProcessRun, onOpenConnectors, onOpenUsage, onOpenLogin, onConfirm, onStartSession, onOpenProvider],
  );
  return (
    // Its own stacking context: a page an agent drives out of sight sits beneath every pane here, and nothing else.
    <div className="relative isolate min-h-0 min-w-0 flex-1">
      <DiffsPool>
        <Surface
          tab={tab}
          envId={envId}
          empty={empty}
          sessions={sessions}
          hasWorkspace={hasWorkspace}
          onCreateWorkspace={onCreateWorkspace}
          files={files}
          onOpenPath={chat.openPath}
          onOpenInBrowser={onOpenFileInBrowser}
          onOpenHistory={onOpenHistory}
          onConfirm={onConfirm}
          renderProcess={renderProcess}
        />
      </DiffsPool>
      {mounted.map(
        (pane) =>
          pane.tab.kind === 'blank' && (
            <div key={pane.id} hidden={!pane.visible} className="absolute inset-0">
              {renderBlank(pane)}
            </div>
          ),
      )}
      <Terminals panes={mounted} onOpenFile={onOpenFile} {...(onClearTerminalInput && { onInputSent: onClearTerminalInput })} />
      <Browsers panes={mounted} sessions={sessions} onPatch={onPatchBrowser} onOpenTab={onOpenBrowserTab} onAdopt={onAdoptBrowserTab} onCloseTab={onCloseBrowserTab} />
      <ChatContext value={chat}>
        <TurnChats panes={mounted} sessions={sessions} />
      </ChatContext>
    </div>
  );
}
