/**
 * What is typed and not saved, kept while the window is loaded again: to ask again for a part's code, or for a new crewd. It is not there
 * once the window is closed. `take` answers null when there is nothing to lose; `give` puts back what a window before this one took.
 */
export function keepThroughReload<T>(name: string, take: () => T | null, give: (kept: T) => void): void {
  if (typeof window === "undefined" || !window.sessionStorage) return;
  const key = `crew:kept:${name}`;
  const held = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  if (held !== null) give(JSON.parse(held) as T);
  window.addEventListener("pagehide", () => {
    const now = take();
    if (now === null) return;
    try {
      sessionStorage.setItem(key, JSON.stringify(now));
    } catch (failure) {
      console.warn(`${name}: not kept`, failure);
    }
  });
}
