import type { ComponentType, ReactNode } from "react";

export type Theme = "light" | "dark";
export type View = "start" | "chat" | "dialog" | "settings";
export type Layout = "inset" | "flat" | "floating" | "island";

/** One knob of a direction: a few curated options, never a free slider. */
export interface Variant {
  key: string;
  label: string;
  options: { id: string; label: string }[];
  /** Defaults to the first option. */
  initial?: string;
}

export interface SlotProps {
  theme: Theme;
  view: View;
  /** What it is lying on. */
  layout?: Layout;
  variants: Record<string, string>;
  /** False in small previews and with reduced motion: draw one frame and stop. */
  live: boolean;
}

/** What a direction may draw itself. Everything else is the same markup dressed by its CSS. */
export interface Slots {
  /** Behind the whole window. */
  Backdrop?: ComponentType<SlotProps>;
  /** Behind the center sheet's content, inside its rounded corners. */
  Canvas?: ComponentType<SlotProps>;
  /** The sign that an agent is working. Default: three quiet dots. */
  Working?: ComponentType<{ size?: number }>;
  /** A bot's face. */
  Face?: ComponentType<{ bot: string; size: number; busy?: boolean }>;
  /** What is left of a provider's quota, 0 to 1. */
  Quota?: ComponentType<{ left: number; label: string }>;
  /** SVG defs the CSS points at (filters, patterns). */
  Defs?: ComponentType;
}

export interface Lever {
  /** What to look at, in plain Spanish. */
  name: string;
  what: string;
  why: string;
}

export interface Direction {
  id: string;
  name: string;
  /** The name a designer would search for. */
  term: string;
  /** One sentence: what it feels like. */
  line: string;
  /** Best theme to look at first. */
  native: Theme;
  layout: Layout;
  /** Two or three sentences: the idea and why it could be Crew. */
  thesis: string;
  levers: Lever[];
  wins: string[];
  risks: string[];
  /** Where it belongs inside the app if the user only wants part of it. */
  where: string;
  refs: { label: string; url?: string; shot?: string }[];
  variants?: Variant[];
  slots?: Slots;
  /** A proposal made with parts of other styles: what comes from which. */
  mix?: { from: string; what: string }[];
  /** Dominant colours, for the swatch strip: light then dark. */
  swatches: { light: string[]; dark: string[] };
}

export type Child = { children?: ReactNode };
