import type { request } from "./registry";

/** Answers in the place of a machine, or asks it with `ask`. */
export type Act = (method: string, params: Record<string, unknown>, envId: string | undefined, ask: typeof request) => Promise<unknown>;

const acts = new Map<string, () => Promise<Act>>();

/** Has these calls go through `load`'s answer first. Only what is acted out does (lib/pretend.ts), and a release has none. */
export function actOut(methods: readonly string[], load: () => Promise<Act>) {
  for (const method of methods) {
    const inner = acts.get(method);
    // Two may have a say in one: the last asks through the first.
    acts.set(method, async () => {
      const [act, under] = await Promise.all([load(), inner?.()]);
      return under ? (name, params, envId, ask) => act(name, params, envId, ((next: string, given: Record<string, unknown>, env?: string) => under(next, given, env, ask)) as typeof request) : act;
    });
  }
}

/** Whether somebody answers it here. */
export const actorOf = (method: string): (() => Promise<Act>) | undefined => acts.get(method);
