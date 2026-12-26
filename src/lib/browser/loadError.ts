export type LoadError = { code: number; description: string; url: string };

const ERR_ABORTED = -3;

/** `did-fail-load` as the page should see it, or null when there is nothing to show. */
export function classifyLoadFailure(
  e: { errorCode: number; errorDescription: string; validatedURL: string; isMainFrame: boolean },
  fallbackUrl: string,
): LoadError | null {
  if (!e.isMainFrame) return null;
  // Chromium reports ERR_ABORTED for redirect and cancel races even when the
  // navigation that replaced it succeeds.
  if (e.errorCode === ERR_ABORTED || e.errorCode === 0) return null;
  return {
    code: e.errorCode,
    description: e.errorDescription || "Unknown error",
    url: e.validatedURL || fallbackUrl,
  };
}

/** Why it did not load, in plain words, and what may be done about it when there is something. */
export function describeLoadError(code: number, host: string): { title: string; detail?: string } {
  switch (code) {
    case -102:
      return { title: `Nothing answers at ${host}`, detail: "It may not be running" };
    case -105:
    case -137:
      return { title: `Could not find ${host}`, detail: "Check the address" };
    case -106:
      return { title: "You are offline" };
    case -7:
    case -118:
      return { title: `${host} took too long to answer` };
    case -109:
    case -111:
    case -130:
      return { title: `Could not reach ${host}` };
    case -21:
      return { title: "The connection changed while the page loaded" };
    case -6:
      return { title: `There is no file ${host} there` };
    case -10:
      return { title: `Crew can't open ${host}`, detail: "Only files of this computer and of the machines it is linked to open here" };
    case -100:
    case -101:
    case -324:
      return { title: `${host} closed the connection` };
    case -310:
      return { title: "This page never stops redirecting", detail: "Clearing this site's data may help" };
  }
  return { title: "This page did not load" };
}
