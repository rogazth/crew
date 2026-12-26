/**
 * The 16 colours a program can ask for by number, in the window's own tones: blue and red are `--info` and `--bad`. Each reads at 4.5:1 or
 * more on every surface a terminal lies on (the test says so), but for the whites in light and the black in dark: a program uses those
 * behind other words, and where it writes with them the terminal itself darkens or lightens them (`minimumContrastRatio`).
 */
export const LIGHT = {
  black: "#1c1c1d",
  red: "#d12a1e",
  green: "#1b7d3c",
  yellow: "#8a6100",
  blue: "#0070d6",
  magenta: "#9b3cb0",
  cyan: "#0b7785",
  white: "#e6e6e8",
  brightBlack: "#6b6b70",
  brightRed: "#b81f15",
  brightGreen: "#13692f",
  brightYellow: "#745100",
  brightBlue: "#005cb3",
  brightMagenta: "#832f96",
  brightCyan: "#07626e",
  brightWhite: "#ffffff",
};

export const DARK: typeof LIGHT = {
  black: "#3a3a3d",
  red: "#f2685e",
  green: "#5fc27e",
  yellow: "#dba84a",
  blue: "#4ba3f5",
  magenta: "#c78cf0",
  cyan: "#48c2ce",
  white: "#d6d6d9",
  brightBlack: "#929297",
  brightRed: "#ff8f86",
  brightGreen: "#88daa0",
  brightYellow: "#f0c878",
  brightBlue: "#84c1ff",
  brightMagenta: "#dab0f8",
  brightCyan: "#7ddbe4",
  brightWhite: "#fafafa",
};

/** What a program's own colours are kept above, too. */
export const LEAST_CONTRAST = 4.5;
