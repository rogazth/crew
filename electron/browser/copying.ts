/** What the listener reads off an event: the DOM's, or a test's stand-in. */
type Copy = { preventDefault(): void; stopImmediatePropagation(): void };
type Target = { addEventListener(type: "copy" | "cut", listener: (event: Copy) => void, capture: boolean): void };

/**
 * A page copies when it is told to by `execCommand`, which asks nobody. While an agent has the page the clipboard is not its own: the
 * person's is what they copied last. This only spares it being undone a moment later: a page can take the listener off, and what holds is
 * in clipboard-guard.ts. Runs in the preload's isolated world, in every frame and before the page's own listeners.
 */
export function watchCopying(target: Target, isAgents: () => boolean): void {
  for (const type of ["copy", "cut"] as const)
    target.addEventListener(
      type,
      (event) => {
        if (!isAgents()) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
}
