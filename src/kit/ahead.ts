import { createElement, lazy, useEffect, useState, type ComponentType, type LazyExoticComponent } from "react";
import { isMoving } from "../lib/windowMoves";

type Module<Props> = { default: ComponentType<Props> };
type Ahead<Props> = { Part: LazyExoticComponent<ComponentType<Props>>; get: () => Promise<unknown> };

/**
 * A part that is not in the first load. One that is here by the time it is drawn is drawn at once: React's own `lazy` would show its fallback
 * first, and then keeps it for 300 ms.
 */
export function ahead<Props>(load: () => Promise<Module<Props>>): Ahead<Props> {
  let here: Module<Props> | null = null;
  const get = () => load().then((module) => (here = module));
  return { get, Part: lazy(() => (here ? ({ then: (done: (module: Module<Props>) => void) => done(here!) } as Promise<Module<Props>>) : get())) };
}

/**
 * The same for a whole page: until its code is here it draws `Meanwhile`, or nothing, and then itself at once. It does
 * not suspend: the window may be up before the code of the page it opens on, and React would hold that page back another 300 ms.
 */
export function aheadPage<Props extends object>(load: () => Promise<Module<Props>>, Meanwhile?: ComponentType<Props>) {
  let here: Module<Props> | null = null;
  const get = () => load().then((module) => (here = module));
  function Part(props: Props) {
    const [module, setModule] = useState(() => here);
    const [lost, setLost] = useState<{ error: unknown } | null>(null);
    useEffect(() => {
      if (!module) get().then(setModule, (error: unknown) => setLost({ error }));
    }, [module]);
    if (lost) throw lost.error;
    if (module) return createElement(module.default, props);
    return Meanwhile ? createElement(Meanwhile, props) : null;
  }
  return { get, Part };
}

/** What is read ahead waits this long at most for the first words on screen. */
const FIRST_MS = 1000;
let wordsShown = () => {};
const firstWords = new Promise<void>((shown) => (wordsShown = shown));
if (typeof window !== "undefined") setTimeout(() => wordsShown(), FIRST_MS);
/** What the person came to read is there: what is only for later may come. */
export const sayWordsShown = () => wordsShown();

/** How long it will wait to be asked while the window is never idle. */
const BY_MS = 1500;
/** While a drawer is moving it looks again this soon, for the gap when that one has stopped. */
const AGAIN_MS = 200;

/** Loads it once the window has nothing else to do, and never before its first words: it rests too while it waits for crewd. A busy window does not put it off forever, and it waits out a drawer that is moving so the two are not drawn at once. Away from what serves it, it is asked for again when it is drawn. */
export function useAhead({ get }: Pick<Ahead<never>, "get">) {
  useEffect(() => {
    let idle = 0;
    let later = 0;
    let gone = false;
    let deadline = 0;
    const load = () => {
      idle = 0;
      later = 0;
      if (gone) return;
      // A moving drawer keeps its frames. Past the wait, it is drawn anyway: leaving it out is the next card coming up after the other has gone.
      if (isMoving() && performance.now() < deadline) {
        later = window.setTimeout(load, AGAIN_MS);
        return;
      }
      void get().catch(() => {});
    };
    void firstWords.then(() => {
      if (gone) return;
      deadline = performance.now() + BY_MS;
      idle = requestIdleCallback(load, { timeout: BY_MS });
    });
    return () => {
      gone = true;
      cancelIdleCallback(idle);
      window.clearTimeout(later);
    };
  }, [get]);
}
