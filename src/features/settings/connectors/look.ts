import { create } from "zustand";
import type { Show } from "../../../lib/connectorEntries";
import { lookInCatalog } from "../../../state/connectorCatalog";
import { letGo } from "./held";

type Look = { show: Show; text: string; /** The one the list was come back from. */ from: string | null };
const ALL: Look = { show: "all", text: "", from: null };

/** What the list was asked to show, for as long as Settings are open: a connector's page goes back to it. */
export const useLook = create<Look>()(() => ALL);

export function showOnly(show: Show) {
  letGo();
  useLook.setState({ show, from: null });
}

export function lookFor(text: string) {
  letGo();
  useLook.setState({ text, from: null });
  lookInCatalog(text);
}

export function forgetLook() {
  letGo();
  useLook.setState(ALL);
}
