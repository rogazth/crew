/**
 * Installed in the page's own world, before its scripts run: `print()` opens the system's window over all of the person's screen and stops
 * the page until it is closed. While an agent has the page it does nothing.
 *
 * The preload hands this function to `executeInMainWorld`, which copies its source into the page. It must not close over imports.
 */
export function quietPrint(isAgents: () => boolean): void {
  const own = window.print;
  const { print } = {
    print() {
      if (!isAgents()) own.call(window);
    },
  };
  Object.defineProperty(window, "print", { configurable: true, enumerable: true, writable: true, value: print });
}
