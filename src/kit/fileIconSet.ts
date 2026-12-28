import sprite from "../assets/file-icons/sprite.svg?raw";
import "../assets/file-icons/palette.css";
import { fileIconId, folderIconId } from "../lib/fileIcons";

/* The icons of files and folders, from the Symbols theme (MIT, src/assets/file-icons; `npm run file-icons` makes them again). Loaded with the first
   file that is drawn (FileIcon.tsx). Each is put in the page once, when it is first needed, and a row only points to it. */

const symbols = new Map<string, string>();
for (const [symbol, id] of sprite.matchAll(/<symbol id="([^"]+)".*?<\/symbol>/gs)) symbols.set(id!, symbol);

/** Ours, in its way: what people write and what they show, which the theme has as any file. */
const drawn = (id: string, ink: string, d: string) => symbols.set(id, `<symbol id="${id}" viewBox="0 0 24 24"><path d="${d}" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></symbol>`);
drawn("fi-words", "var(--fi-blue-600,#2563EB)", "M6 3h7.4l5.6 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM9 12h6M9 16h4");
drawn("fi-slides", "var(--fi-orange-600,#EA580C)", "M5 4h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM12 16v4M9 20h6M9 12v-1M12 12V8M15 12v-2");

const holder = document.createElementNS("http://www.w3.org/2000/svg", "svg");
holder.setAttribute("aria-hidden", "true");
holder.setAttribute("style", "position:absolute;width:0;height:0;overflow:hidden");
document.body.append(holder);

/** Where its drawing is: what a `<use>` points to. */
export function drawingOf(name: string, folder: boolean): string {
  const id = folder ? folderIconId(name) : fileIconId(name);
  const symbol = symbols.get(id);
  if (symbol) {
    symbols.delete(id);
    holder.insertAdjacentHTML("beforeend", symbol);
  }
  return `#${id}`;
}
