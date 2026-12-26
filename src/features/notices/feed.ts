import { Toast } from "@base-ui/react/toast";
import { closeToast, readingToast, useToasts, type Toast as Said } from "../../state/toasts";

export type Held = { said: Said };
export const stack = Toast.createToastManager<Held>();

/** What the stack has at once. The rest of what is said waits its turn: hundreds in the window at once hold it up. */
const MOST = 5;
/** Between two that push one out: the one that goes takes a moment to, and many on their way would pile up. */
const PUSH_MS = 300;

/** Those the stack should have, of a list with the newest first: what waits for the person before the rest, and of each the newest. */
const chosen = (list: readonly Said[]) => new Set([...list.filter((said) => said.waits), ...list.filter((said) => !said.waits)].slice(0, MOST).map(({ id }) => id));

/** Gives the stack what is said, and takes from it what no longer is. One that leaves keeps its words until it is out. The answer ends it. */
export function feed(): () => void {
  const given = new Map<string, Said>();
  let pushed = 0;
  let later: ReturnType<typeof setTimeout> | undefined;
  const takeBack = (id: string) => {
    given.delete(id);
    stack.close(id);
  };
  const add = (said: Said) => {
    const { id } = said;
    given.set(id, said);
    stack.add({
      id,
      data: { said },
      // Closed there, by a swipe, Escape or its x.
      onClose: () => {
        if (given.delete(id)) closeToast(id);
      },
    });
  };
  /** The one in front is the last that was given. */
  const read = () => readingToast([...given.keys()].at(-1) ?? "");
  const give = (list: readonly Said[]) => {
    fill(list);
    read();
  };
  const fill = (list: readonly Said[]) => {
    const now = new Set(list.map(({ id }) => id));
    for (const id of [...given.keys()]) if (!now.has(id)) takeBack(id);
    for (const said of list) {
      const before = given.get(said.id);
      if (!before || before === said) continue;
      given.set(said.id, said);
      stack.update(said.id, { data: { said } });
    }
    const wanted = chosen(list);
    const missing = list.filter(({ id }) => wanted.has(id) && !given.has(id));
    const free = Math.min(missing.length, MOST - given.size);
    // The oldest first, so the newest ends in front.
    for (const said of missing.slice(0, free).toReversed()) add(said);
    const next = missing[free];
    if (!next) return;
    const wait = pushed + PUSH_MS - Date.now();
    if (wait <= 0) {
      pushed = Date.now();
      takeBack(list.findLast(({ id }) => given.has(id) && !wanted.has(id))!.id);
      add(next);
    }
    if (wait > 0 || missing.length > free + 1) {
      later ??= setTimeout(
        () => {
          later = undefined;
          give(useToasts.getState().list);
        },
        wait > 0 ? wait : PUSH_MS,
      );
    }
  };
  give(useToasts.getState().list);
  const stop = useToasts.subscribe(({ list }) => give(list));
  return () => {
    stop();
    clearTimeout(later);
    for (const id of [...given.keys()]) takeBack(id);
    readingToast(undefined);
  };
}
