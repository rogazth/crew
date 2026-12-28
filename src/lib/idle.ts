/** Safari has no `requestIdleCallback`. There, what waits for the window to be idle goes once it has drawn what it is on. */
export function fillIdle() {
  if (typeof window.requestIdleCallback === "function") return;
  window.requestIdleCallback = (go) => window.setTimeout(() => go({ didTimeout: false, timeRemaining: () => 8 }), 50);
  window.cancelIdleCallback = (id) => window.clearTimeout(id);
}

fillIdle();
