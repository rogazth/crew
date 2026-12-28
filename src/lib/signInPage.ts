import { browserHost, openUrl } from "./host";
import type { ProviderSignInStatus } from "./protocol";

/** A page to sign in on, in the person's own browser, and where it sends them back. */
export type SignInPage = { state: string; authUrl: string; redirectUri: string };

/** Opens it, and waits until it sends the person back: the whole address it did with, or null if it was given up. Throws, with why, when it can't go on. */
export async function catchRedirect({ state, authUrl, redirectUri }: SignInPage): Promise<string | null> {
  const host = browserHost();
  if (!host?.signIn) throw new Error("Signing in needs the desktop app");
  const outcome = await host.signIn({ state, authUrl, redirectUri });
  if (outcome.kind === "failed") throw new Error(outcome.message);
  return outcome.kind === "caught" ? outcome.url : null;
}

const watched = new Map<string, () => void>();

/** Gives it up: whoever waits for it hears that nobody came back. */
export function giveUpSignIn(state: string) {
  const stop = watched.get(state);
  if (stop) stop();
  else void browserHost()?.abortSignIn?.(state);
}

const LOOK_MS = 1000;

/** The same, for a page that sends the person back to a CLI: only its machine knows how it went. Answers whether they came back. */
export async function watchSignIn({ state, authUrl }: SignInPage, status: () => Promise<ProviderSignInStatus>): Promise<boolean> {
  let stopped = false;
  let wake = () => {};
  watched.set(state, () => {
    stopped = true;
    wake();
  });
  try {
    await openUrl(authUrl);
    for (;;) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, LOOK_MS);
        wake = () => (clearTimeout(timer), resolve());
      });
      if (stopped) return false;
      const { waiting, error } = await status();
      if (stopped) return false;
      if (waiting) continue;
      if (error) throw new Error(error);
      return true;
    }
  } finally {
    watched.delete(state);
  }
}
