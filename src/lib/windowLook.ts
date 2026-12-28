const DARK_MODE = matchMedia("(prefers-color-scheme: dark)");
const CALM = matchMedia("(prefers-reduced-motion: reduce)");

export const isDark = () => DARK_MODE.matches;
export const isCalm = () => CALM.matches;

/** Hears the window turn light or dark, or calm. */
export function onLook(listener: () => void): () => void {
  DARK_MODE.addEventListener("change", listener);
  CALM.addEventListener("change", listener);
  return () => {
    DARK_MODE.removeEventListener("change", listener);
    CALM.removeEventListener("change", listener);
  };
}
