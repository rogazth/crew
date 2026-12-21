// A sign-in, for whoever started it: its page opens in the person's default
// browser, and the service sends it back to a loopback redirect URI. Crew
// listens there (electron/browser/sign-in-ipc.ts) for a connector, on its own
// URI, and for a provider server's CLI on another machine; a CLI on this Mac
// listens for itself, and the daemon says how that went (`watchSignIn`).
// Where a caught URL goes is the caller's: a connector's to `vault_callback`,
// a provider server's to `provider_server_callback` on the machine whose CLI
// asked.
import { browserHost, openUrl } from "./host";
import type { ProviderSignInStatus } from "./protocol";

/** Where the person finishes a sign-in. */
export const CONTINUE_SIGN_IN = "Continue on the sign-in page";

/** A page to sign in on, and the redirect that ends it. */
export type SignInPage = { state: string; authUrl: string; redirectUri: string };

/**
 * The redirect a service would send back, for where there is no app around the
 * window (the browser-only mock): the redirect URI with a code and the state.
 */
export function mockRedirect(redirectUri: string, state: string): string {
  const join = redirectUri.includes("?") ? "&" : "?";
  return `${redirectUri}${join}code=mock&state=${encodeURIComponent(state)}`;
}

/**
 * Opens the page and resolves with the redirect Crew's listener caught, whole,
 * or null when the sign-in was given up first. One that couldn't go on (the
 * port taken, its time up) throws, with why.
 */
export async function catchRedirect(page: SignInPage): Promise<string | null> {
  const host = browserHost();
  if (!host?.signIn) return mockRedirect(page.redirectUri, page.state);
  const outcome = await host.signIn({ state: page.state, authUrl: page.authUrl, redirectUri: page.redirectUri });
  if (outcome.kind === "caught") return outcome.url;
  if (outcome.kind === "failed") throw new Error(outcome.message);
  return null;
}

/** The sign-ins `watchSignIn` follows, by state: each one's way to stop. */
const watched = new Map<string, () => void>();

/** Gives up on a sign-in; whoever waits on it hears it was closed. */
export function abortSignIn(state: string): void {
  const stop = watched.get(state);
  if (stop) return stop();
  void browserHost()?.abortSignIn?.(state);
}

export type SignInEnd<T> = { kind: "done"; value: T } | { kind: "closed" };

/**
 * A whole sign-in Crew listens for: the page, then the caught URL to
 * `deliver`, the daemon that holds the flow. Giving up first tells `cancel`
 * instead. A throw from either step reaches the caller, after `cancel`.
 */
export async function runSignIn<T>(
  page: SignInPage,
  to: { deliver: (url: string) => Promise<T>; cancel: () => Promise<unknown> },
): Promise<SignInEnd<T>> {
  let url: string | null;
  try {
    url = await catchRedirect(page);
  } catch (error) {
    await to.cancel().catch(() => {});
    throw error;
  }
  if (url === null) {
    await to.cancel().catch(() => {});
    return { kind: "closed" };
  }
  return { kind: "done", value: await to.deliver(url) };
}

const WATCH_MS = 1000;

/**
 * A whole sign-in a CLI on this Mac listens for: the page, then `status` until
 * the daemon says it ended. Giving up, or Crew's window reloading or closing,
 * tells `cancel`.
 */
export async function watchSignIn(
  page: { state: string; authUrl: string },
  to: { status: () => Promise<ProviderSignInStatus>; cancel: () => Promise<unknown> },
): Promise<SignInEnd<void>> {
  let stopped = false;
  let wake = () => {};
  const cancel = () => to.cancel().catch(() => {});
  const leave = () => void cancel();
  watched.set(page.state, () => {
    stopped = true;
    wake();
  });
  globalThis.addEventListener?.("pagehide", leave);
  try {
    await openUrl(page.authUrl);
    while (!stopped) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, WATCH_MS);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      if (stopped) break;
      const { waiting, error } = await to.status();
      if (waiting || stopped) continue;
      if (error) throw new Error(error);
      return { kind: "done", value: undefined };
    }
    await cancel();
    return { kind: "closed" };
  } catch (error) {
    await cancel();
    throw error;
  } finally {
    watched.delete(page.state);
    globalThis.removeEventListener?.("pagehide", leave);
  }
}
