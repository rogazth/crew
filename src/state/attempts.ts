import { failureText } from "../lib/failure";

type Problems = { problems: Record<string, string> };

/** What it is to save something is tried under: what goes wrong with that is said by its form, and not with the rest that is done to it. */
export const savingOf = (id: string): string => `save ${id}`;

/** Tries things, and keeps in `store` what went wrong with the last one, by the key of what it was tried on. */
export function attemptsIn(store: { setState: (change: (state: Problems) => Problems) => void }) {
  const say = (key: string, problem: string | null) =>
    store.setState(({ problems: { [key]: _, ...problems } }) => ({ problems: problem ? { ...problems, [key]: problem } : problems }));

  /** Whether it went well. */
  async function attempt(key: string, act: () => Promise<unknown>): Promise<boolean> {
    say(key, null);
    try {
      await act();
      return true;
    } catch (failure) {
      say(key, failureText(failure));
      return false;
    }
  }
  return { attempt, forget: (key: string) => say(key, null) };
}
