import { createElement, lazy, useEffect, useState, type ComponentType, type LazyExoticComponent } from "react";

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
 * The same for a whole page, which has nothing to show meanwhile: until its code is here it draws nothing, and then itself at once. It does
 * not suspend: the window may be up before the code of the page it opens on, and React would hold that page back another 300 ms.
 */
export function aheadPage<Props extends object>(load: () => Promise<Module<Props>>) {
  let here: Module<Props> | null = null;
  const get = () => load().then((module) => (here = module));
  function Part(props: Props) {
    const [module, setModule] = useState(() => here);
    const [lost, setLost] = useState<{ error: unknown } | null>(null);
    useEffect(() => {
      if (!module) get().then(setModule, (error: unknown) => setLost({ error }));
    }, [module]);
    if (lost) throw lost.error;
    return module && createElement(module.default, props);
  }
  return { get, Part };
}

/** Loads it once the window has nothing else to do. Away from what serves it, it is asked for again when it is drawn. */
export function useAhead({ get }: Pick<Ahead<never>, "get">) {
  useEffect(() => {
    const idle = requestIdleCallback(() => void get().catch(() => {}));
    return () => cancelIdleCallback(idle);
  }, [get]);
}
