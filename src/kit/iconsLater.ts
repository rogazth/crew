import type Shapes from "@hugeicons/core-free-icons/Add01Icon";

/** The icons only the browser draws. They come with it (webIcons.ts), and are drawn by name as the rest. */
export type WebIcon = "camera" | "code" | "cookies" | "download" | "external" | "forward" | "location" | "lock" | "microphone" | "minus" | "notifications" | "phone" | "print" | "private" | "responsive" | "swap" | "tablet" | "zoom";
export const webIcons: Partial<Record<WebIcon, typeof Shapes>> = {};
