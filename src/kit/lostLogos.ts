import { create } from "zustand";

/** The addresses that turned out to have no picture. With the network back they are looked at again. */
const useLost = create<Readonly<Record<string, true>>>()(() => ({}));
if (typeof window !== "undefined") window.addEventListener("online", () => useLost.setState({}, true));

export const sayLost = (src: string) => useLost.setState({ [src]: true });

/** Tells of each whether it has a picture to show, as far as is known. */
export function useHasLogo(): (src: string | null) => src is string {
  const lost = useLost();
  return (src): src is string => Boolean(src) && !lost[src!];
}
