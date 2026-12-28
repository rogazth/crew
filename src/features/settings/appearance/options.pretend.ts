import { familyOf, monospacesHere, SYSTEM_FONT } from "../../../lib/monospaces";
import { setAppearance, useAppearance } from "../../../state/appearance.pretend";

const sizes = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => ({ id: `${from + at}`, label: `${from + at} px` }));
export const CHAT_SIZES = sizes(12, 20);
export const TERMINAL_SIZES = sizes(10, 20);

/** The same, where its letters are at its ends: the number is enough, and there is little room for it on a phone. */
export const bare = (steps: typeof CHAT_SIZES) => steps.map(({ id }) => ({ id, label: id }));

/** What a terminal is written with, as CSS says it. */
export function useTerminalLetter() {
  const { terminalFont, terminalSize, ligatures } = useAppearance();
  return { fontFamily: familyOf(terminalFont), fontSize: terminalSize, fontVariantLigatures: ligatures ? "normal" : "none" };
}

/** The fonts there are, and the one chosen. A font may have no ligatures: with one of those they are off. */
export function useTerminalFont() {
  const { terminalFont, ligatures } = useAppearance();
  const fonts = monospacesHere();
  const joins = (name: string) => (fonts.find((font) => font.name === name) ?? SYSTEM_FONT).joins;
  return {
    fonts: fonts.map(({ name }) => ({ value: name, label: name, font: familyOf(name) })),
    font: terminalFont,
    joins: joins(terminalFont),
    choose: (font: string) => setAppearance({ terminalFont: font, ligatures: ligatures && joins(font) }),
  };
}
