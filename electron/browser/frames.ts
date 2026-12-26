/**
 * What a page shows of other sites, in its frames. Leave for a site is not leave for whoever it frames: they are the person's signed-in
 * pages too. A picture of the page is taken with those frames drawn empty, each by its own document, which nothing in the page around it
 * can undo.
 */

import type { WebContents, WebFrameMain } from "electron";
import { siteOf, type Place } from "../../src/lib/browser/site";
import type { May } from "./document";

const TRIES = 4;
const placeOf = ({ url, origin }: WebFrameMain): Place => ({ url, origin });

/** The frames of sites `may` does not let by. One with no site of its own (srcdoc, data) is what the page around it wrote. */
function others(page: WebContents, may: May): WebFrameMain[] {
  return page.mainFrame.framesInSubtree.filter((frame) => {
    if (frame === page.mainFrame || frame.detached) return false;
    const place = placeOf(frame);
    return (siteOf(place.origin) ?? siteOf(place.url)) !== null && !may(place);
  });
}

/** Two frames of its own, so what was drawn of it is gone. One out of sight draws none. */
const DRAWN = "new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 34))); setTimeout(done, 300); })";
const EMPTY = `(() => { const { style } = document.documentElement; const was = [style.getPropertyValue("display"), style.getPropertyPriority("display")]; style.setProperty("display", "none", "important"); return was; })()`;
const back = ([value, priority]: [string, string]) => `document.documentElement.style.${value ? `setProperty("display", ${JSON.stringify(value)}, ${JSON.stringify(priority)})` : `removeProperty("display")`}; 1`;

/** Does `work` with those frames empty. One that comes up meanwhile spoils it: it is done again, and in the end not at all. */
export async function apart<T>(page: WebContents, may: May, work: () => Promise<T>): Promise<T> {
  for (let tries = 0; tries < TRIES; tries++) {
    let moved = false;
    const move = () => (moved = true);
    page.on("frame-created", move);
    page.on("did-frame-navigate", move);
    const emptied: [WebFrameMain, [string, string]][] = [];
    try {
      const hidden = others(page, may);
      for (const frame of hidden) emptied.push([frame, (await frame.executeJavaScript(EMPTY)) as [string, string]]);
      await Promise.all(hidden.map((frame) => frame.executeJavaScript(DRAWN)));
      const done = await work();
      if (!moved && others(page, may).every((frame) => hidden.includes(frame))) return done;
    } catch (error) {
      // A frame that went while it was emptied shows nothing. Anything else is the work's own.
      if (!moved) throw error;
    } finally {
      page.off("frame-created", move);
      page.off("did-frame-navigate", move);
      for (const [frame, was] of emptied) if (!frame.detached) void frame.executeJavaScript(back(was)).catch(() => {});
    }
  }
  throw new Error("The page keeps changing the frames it shows of sites the user has not let you use, so no picture was taken. browser_snapshot still reads the page itself.");
}
