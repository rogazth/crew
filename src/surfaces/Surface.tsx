import { Suspense, useEffect, type ReactNode } from "react";
import { EmptyState } from "./EmptyState";
import { HistoryView } from "./HistoryView";
import { fileView, preloadFileTab } from "./load";
import { StubView } from "./StubView";
import type { Confirm } from "../chrome/ConfirmDialog";
import { commandKeys } from "../lib/commands";
import { preloadWhenIdle } from "../lib/preloadable";
import type { ProjectFile, Session, Tab } from "../lib/types";
import { fileKey } from "../lib/fileKey";

export type ProcessTabOf = Extract<Tab, { kind: "process" }>;

const FileView = fileView.Component;

type Props = {
  tab: Tab | null;
  /** The machine of the workspace on screen. */
  envId: string;
  /** What shows with no tab open, in place of the hint to open one. */
  empty?: ReactNode;
  sessions: Session[];
  hasWorkspace: boolean;
  onCreateWorkspace: () => void;
  files: ProjectFile[];
  onOpenPath: (path: string) => void;
  /** An HTML or SVG file rendered in a page tab. */
  onOpenInBrowser: (file: { path: string; relative: string }) => void;
  /** A history entry picked: the history tab becomes the page, as a browser's does. */
  onOpenHistory: (url: string) => void;
  onConfirm: (confirm: Confirm) => void;
  /** What a command's tab shows: the shell holds the commands, not the panes. */
  renderProcess: (tab: ProcessTabOf) => ReactNode;
};

/** Routes the active tab to whatever fills the pane. Turn chats and terminals stay mounted in their overlays. */
export function Surface({
  tab,
  envId,
  empty,
  sessions,
  hasWorkspace,
  onCreateWorkspace,
  files,
  onOpenPath,
  onOpenInBrowser,
  onOpenHistory,
  onConfirm,
  renderProcess,
}: Props) {
  // Before the first file tab, so it does not wait out Suspense's reveal
  // throttle. ⌘K's Files asks too, for a file opened before the window is idle.
  useEffect(() => preloadWhenIdle(preloadFileTab), []);

  if (!hasWorkspace) {
    return (
      <EmptyState
        title="No workspace"
        action={{ label: "New workspace", onClick: onCreateWorkspace }}
      />
    );
  }
  if (!tab) {
    if (empty) return empty;
    return (
      <EmptyState title={`Open a bot or session, or ${commandKeys("open-palette")} to find one or a file`} />
    );
  }
  if (tab.kind === "stub") {
    if (tab.stub === "terminal") return null;
    if (tab.stub === "history") return <HistoryView onOpen={onOpenHistory} onConfirm={onConfirm} />;
    return <StubView stub={tab.stub} title={tab.title} />;
  }
  // Mounted only while on screen: a command runs on in the daemon, and its
  // terminal paints again from the log when the tab comes back.
  if (tab.kind === "process") return renderProcess(tab);
  // Pages stay mounted in their own overlay, like terminals: a file's too. So do blank tabs, with what was typed in them.
  if (tab.kind === "browser" || tab.kind === "blank") return null;
  if (tab.kind === "file") {
    // Keyed by path: CodeView keeps its previous item when only props change,
    // which rendered the old file's contents under the new tab's header.
    return (
      <Suspense fallback={null}>
        <FileView
          key={fileKey(envId, tab.path)}
          path={tab.path}
          relative={tab.relative}
          envId={envId}
          files={files}
          onOpenPath={onOpenPath}
          onOpenInBrowser={onOpenInBrowser}
        />
      </Suspense>
    );
  }

  const session = sessions.find((s) => s.id === tab.sessionId);
  if (!session) return <EmptyState title="Session not found" />;
  return null;
}
