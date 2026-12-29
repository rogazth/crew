import { useEffect, useEffectEvent } from "react";
import { create } from "zustand";
import { forgetDown, leftKey } from "../lib/left";
import { keepThroughReload } from "./keepThroughReload";
import { settingsOpen } from "./settings";
import { closeTab, holdClosing, onTabClosed, placeTab, PLACES, selectTab, sideOf, sidesOf, useTabs, type CloseAct, type Place, type Tab, type TabSide } from "./tabs";

/** The one that is not made yet. */
export const NEW = "new";

/** What is typed over something: as it was at the first change, and as it is now. */
export type Edit<Form = object> = { was: Form; now: Form };

export type Subview = {
  /** The one that is open, or null for the place's list. */
  id: string | null;
  /** Which time something was opened, over all of them: one draft is told from the next by it. */
  visit: number;
  edit: Edit | null;
  /** Asked whether to let go of what was typed: on the way `back` to the list, to `stay` with it as it was, or to `close` the place's tab. */
  asking: "back" | "stay" | "close" | null;
  /** The one the list was come back from: the keys go to its card. */
  from: string | null;
  /** What a new one already has, from where it was asked for. */
  start: object | null;
  /** The one it was opened in, which is what it goes back to. */
  within: string | null;
};

const LIST: Subview = { id: null, visit: 0, edit: null, asking: null, from: null, start: null, within: null };

/** What is open inside each place, by workspace: coming back to its tab finds it as it was left, with what was typed. Closing the tab ends it. */
export const useSubviews = create<Record<string, Subview>>()(() => ({}));

const keyOf = (workspaceId: string, place: Place) => `${workspaceId}/${place}`;
export const subviewOf = (state: Record<string, Subview>, workspaceId: string, place: Place): Subview => state[keyOf(workspaceId, place)] ?? LIST;

/** What a place's page is of, for how far down it was left (lib/left.ts): its list, or the one that is open. */
export const placeLeft = (workspaceId: string, place: Place, id?: string): string => leftKey("place", workspaceId, place, ...(id === undefined ? [] : [id]));

function change(workspaceId: string, place: Place, to: (view: Subview) => Partial<Subview>) {
  useSubviews.setState((state) => {
    const view = subviewOf(state, workspaceId, place);
    return { [keyOf(workspaceId, place)]: { ...view, ...to(view) } };
  });
}

let visits = 0;
/** Opens one of the list, or a new one (`NEW`), which may `start` with something. `within`: from the page of another one. */
export const goInside = (workspaceId: string, place: Place, id: string, start: object | null = null, within: string | null = null) => {
  forgetDown("place", workspaceId, place, id);
  change(workspaceId, place, () => ({ ...LIST, id, visit: ++visits, start, within }));
};

/** Back to the list, or to the one it was opened in. What is typed and not saved is asked about first. */
export const goBack = (workspaceId: string, place: Place, /** What that one is in, in turn. */ within: string | null = null) =>
  change(workspaceId, place, (view) => (view.id === null ? {} : view.edit ? { asking: "back" } : { ...LIST, id: view.within, within, from: view.id }));

/** Has a place at its list (null) or at one of its own, as it was left: what is come back to on a phone. */
export const showInside = (workspaceId: string, place: Place, id: string | null, within: string | null = null) => {
  const view = subviewOf(useSubviews.getState(), workspaceId, place);
  if (view.id !== id) change(workspaceId, place, () => ({ ...LIST, id, visit: id === null ? 0 : ++visits, within, from: view.id }));
};

/** What is open, or what it was opened in, goes by another id, or is no more (null). */
export const renameInside = (workspaceId: string, place: Place, to: (view: Subview) => Pick<Subview, "id" | "within">) => change(workspaceId, place, to);

/** Asks whether to put it back as it was, and stay. */
export const askToUndo = (workspaceId: string, place: Place) => change(workspaceId, place, (view) => (view.edit ? { asking: "stay" } : {}));

/** Goes on typing. */
export const stayInside = (workspaceId: string, place: Place) => change(workspaceId, place, () => ({ asking: null }));

/** Lets go of what was typed, and goes on the way it was asked on. */
export function discardEdit(workspaceId: string, place: Place) {
  const { asking } = subviewOf(useSubviews.getState(), workspaceId, place);
  change(workspaceId, place, (view) => (asking === "back" ? { ...LIST, from: view.id } : { edit: null, asking: null }));
  const { key } = placeTab(place);
  const side = asking === "close" && sideOf(sidesOf(useTabs.getState(), workspaceId), key);
  if (side) closeTab(workspaceId, side, key);
}

/** What was open is no more, deleted here or somewhere else: what was typed over it has nowhere to go, and nothing asks about it. */
export function dropEdit(workspaceId: string, place: Place) {
  if (subviewOf(useSubviews.getState(), workspaceId, place).edit) change(workspaceId, place, () => ({ edit: null, asking: null }));
}

/** A place with something typed and not saved asks first, in its own page. Closed again while it asks, it goes, as a terminal does. */
function hold(workspaceId: string, side: TabSide, tab: Tab, { answers }: CloseAct): boolean {
  if (tab.kind !== "place") return false;
  const { edit, asking } = subviewOf(useSubviews.getState(), workspaceId, tab.place);
  if (!edit || (answers && asking === "close")) return false;
  change(workspaceId, tab.place, () => ({ asking: "close" }));
  selectTab(workspaceId, side, tab.key);
  return true;
}

/** Follows the tabs of the places: one that closes, whichever way, starts over from its list the next time it opens. */
export function startSubviews() {
  keepThroughReload(
    "places",
    () => {
      const typed = Object.entries(useSubviews.getState()).flatMap(([key, view]) => (view.edit ? [[key, { ...view, asking: null }] as const] : []));
      return typed.length > 0 ? Object.fromEntries(typed) : null;
    },
    (kept: Record<string, Subview>) => {
      visits = Math.max(visits, ...Object.values(kept).map(({ visit }) => visit));
      useSubviews.setState(kept);
    },
  );
  holdClosing(hold);
  onTabClosed((id, key) => {
    const place = PLACES.find((one) => placeTab(one).key === key);
    if (!place) return;
    forgetDown("place", id, place);
    if (keyOf(id, place) in useSubviews.getState()) change(id, place, () => LIST);
  });
}

/** Whether the list shows after something of it was open: it was come back from, or it is no more. */
export const wasInside = (state: Record<string, Subview>, workspaceId: string, place: Place): boolean => {
  const { id, from } = subviewOf(state, workspaceId, place);
  return id !== null || from !== null;
};

/** An edit once more is typed. Back to how it was, there is none. */
export function typedOver<Form extends object>(edit: Edit<Form> | null, base: Form, typed: Partial<Form>): Edit<Form> | null {
  const was = edit?.was ?? base;
  const now = { ...(edit?.now ?? base), ...typed };
  return JSON.stringify(was) === JSON.stringify(now) ? null : { was, now };
}

/** An edit once it was saved: what was typed since it was sent stays. */
export const typedSince = <Form extends object>(edit: Edit<Form> | null, saved: Form | null): Edit<Form> | null => (edit && edit.now !== saved ? { was: saved ?? edit.was, now: edit.now } : null);

/** Types over what is open. Back to how it was, there is nothing to save. */
export const typeInside = <Form extends object>(workspaceId: string, place: Place, base: Form, typed: Partial<Form>) =>
  change(workspaceId, place, ({ edit }) => ({ edit: typedOver(edit as Edit<Form> | null, base, typed), asking: null }));

/** What was typed in a visit is saved as `id`: that is what is open, unless something else was opened since. */
export const savedInside = (workspaceId: string, place: Place, visit: number, id: string, saved: object | null) =>
  change(workspaceId, place, (view) => {
    if (view.visit !== visit) return {};
    return { ...LIST, id, visit, edit: typedSince(view.edit, saved) };
  });

const FLOATING = "[data-open]:is([role=dialog], [data-side])";

/** Escape goes back, when nothing that is open over the page is there to take it. `mine`: whether the page is what the person is on. */
export function useEscape(mine: () => boolean, back: () => void) {
  const go = useEffectEvent(back);
  const here = useEffectEvent(mine);
  useEffect(() => {
    let floating = false;
    // Before any of them hears it, and closes.
    const before = () => (floating = document.querySelector(FLOATING) !== null);
    const press = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || floating || !here()) return;
      event.preventDefault();
      go();
    };
    document.addEventListener("keydown", before, true);
    document.addEventListener("keydown", press);
    return () => {
      document.removeEventListener("keydown", before, true);
      document.removeEventListener("keydown", press);
    };
  }, []);
}

/** The same, from what is inside a place, on the side the person used last. */
export const useWayBack = (side: TabSide, back: () => void) => useEscape(() => useTabs.getState().side === side && !settingsOpen(), back);

/** What the page of one of a place's own needs: what is typed over it, and the ways out. */
export function useInside<Form extends object>(workspaceId: string, place: Place, side: TabSide) {
  const edit = useSubviews((state) => subviewOf(state, workspaceId, place).edit as Edit<Form> | null);
  const asking = useSubviews((state) => subviewOf(state, workspaceId, place).asking !== null);
  const visit = useSubviews((state) => subviewOf(state, workspaceId, place).visit);
  const back = () => goBack(workspaceId, place);
  useWayBack(side, back);
  return {
    edit,
    visit,
    asking,
    back,
    onUndo: () => askToUndo(workspaceId, place),
    onStay: () => stayInside(workspaceId, place),
    onDiscard: () => discardEdit(workspaceId, place),
    type: (base: Form, typed: Partial<Form>) => typeInside(workspaceId, place, base, typed),
  };
}
