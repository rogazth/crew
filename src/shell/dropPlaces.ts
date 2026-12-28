import { dropZone } from "../kit/drop";
import { attachBrought, attachThings, cantAttach } from "../state/attach";
import { useCarry } from "../state/carry";
import { openFileOn } from "../state/fileTabs";
import { endPeek } from "../state/frame";
import { openSession, selectTab, stripOf, useTabs, type TabSide } from "../state/tabs";
import { showToast } from "../state/toasts";

/** The bots and the chats of the sidebar take files: the chat opens with them in its composer, and nothing is sent. */
export function dropOnList(list: HTMLElement, workspaceId: string): () => void {
  const rowAt = (at: Element) => at.closest<HTMLElement>("[data-bot], [data-chat]");
  const chatOf = ({ dataset }: HTMLElement) => dataset.bot ?? dataset.chat!;
  return dropZone(list, {
    takes: (load, at) => {
      const row = rowAt(at);
      if (!row) return null;
      const no = load.is === "own" ? cantAttach(chatOf(row), useCarry.getState().things) : null;
      return no ? { refuses: no } : { as: "into", spot: row, says: "Attach in its chat" };
    },
    drop: (load, at, brought) => {
      const row = rowAt(at)!;
      const chat = chatOf(row);
      openSession(workspaceId, chat);
      endPeek();
      if (load.is === "own") attachThings(chat, useCarry.getState().things);
      else void attachBrought(chat, brought!, (why) => showToast({ title: "Not attached", text: why, failed: true, waits: true }));
      return () => row.querySelector("[data-bot-face]") ?? row;
    },
    scrolls: () => ({ box: list, axis: "y" }),
  });
}

/** A tab opens when what is held is kept on it: what takes it may be behind another. And a side opens the files of the app that come from
 *  elsewhere, wherever its page does not want them for itself. */
export function openOnTabs(workspaceId: string, side: TabSide): () => void {
  const strip = document.querySelector<HTMLElement>(side === "middle" ? ".win-main .win-strip" : ".win-panel .win-strip");
  if (!strip) return () => {};
  const whole = strip.parentElement!;
  const files = () => useCarry.getState().things.filter(({ folder }) => !folder);
  const stopWhole = dropZone(whole, {
    takes: (load) => {
      if (load.is !== "own" || useCarry.getState().off === side || files().length === 0) return null;
      return { as: "all", spot: whole.querySelector("[role=tabpanel]"), says: "Drop to open", art: { files: files().map(({ name }) => name) } };
    },
    drop: () => {
      const [first, ...rest] = files();
      openFileOn(workspaceId, first!, side, true);
      // Each in its tab, and the first is the one that shows.
      const key = stripOf(useTabs.getState(), workspaceId, side).active;
      for (const file of rest) openFileOn(workspaceId, file, side, true);
      selectTab(workspaceId, side, key);
      return () => strip.querySelector(`[data-tab="${CSS.escape(key)}"]`);
    },
  });
  const stopStrip = dropZone(strip, {
    spring: (at) => {
      const tab = at.closest<HTMLElement>("[data-tab]");
      return tab && !tab.querySelector("[role=tab][aria-selected=true]") ? { on: tab, open: () => selectTab(workspaceId, side, tab.dataset.tab!) } : null;
    },
    scrolls: () => {
      const box = strip.querySelector<HTMLElement>(".win-tabs");
      return box && { box, axis: "x" };
    },
  });
  return () => {
    stopWhole();
    stopStrip();
  };
}
