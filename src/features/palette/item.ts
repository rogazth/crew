import type { ComponentType } from "react";
import type { IconName } from "../../kit/Icon";
import type { ThingName } from "../../kit/Thing";
import type { Place, TabSide } from "../../state/tabs";

/** What leads a row. What is a thing has its picture: who a chat is with, a workspace's, a file's by its name, a place's or that of what is made. What is
 *  only done to what is there has an icon. */
export type Lead = { chat: string } | { workspace: string } | { file: string } | { thing: ThingName } | { icon: IconName };

/** `go` leaves for somewhere else, so the keys do not come back to where they were. `act` changes something here. */
export type Does = { go: (side?: TabSide) => void } | { act: () => unknown } | { rename: string };

export type Item = {
  key: string;
  lead: Lead;
  name: string;
  /** Its name under its picture, where the title over it says the rest. */
  short?: string;
  /** What tells it from another with its name. */
  fact?: string | undefined;
  does: Does;
  /** Other words it is found by. */
  also?: string;
  /** In the workspace on screen. */
  here?: boolean;
  /** When it last moved. */
  at?: number;
};

export type Group = { label: string | null; items: Item[] };

/** What the palette draws or opens and another part of the window has. */
export type Window = {
  places: Record<Place, { name: string }>;
  /** Who a chat is with, drawn as in the sidebar. */
  Mark: ComponentType<{ id: string; size: number }>;
  onNewWorkspace: () => void;
  /** Whether those keys close it: the ones that open it, and a tab's. `run`: not one of the many of a key held down. */
  closing: (event: KeyboardEvent) => { run: boolean } | null;
  /** Whether those keys are the ones of the Search page: here they take the words there. */
  searching: (event: KeyboardEvent) => boolean;
};
