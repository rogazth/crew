import { onNewTab } from "../../state/tabs";

/** The workspace whose new tab, on the right side, the person has just come to, until its page shows. */
let asked: string | null = null;
let shown: { workspaceId: string; focus: () => void } | null = null;

/** The arrows go along the strip and open each tab they pass: the keys stay there. */
const alongTheStrip = () => Boolean(document.activeElement?.matches("[data-tab=new] [role=tab]:focus-visible"));

onNewTab((workspaceId, side, by) => {
  if (side !== "right" || (by === "went" && alongTheStrip())) return;
  if (shown?.workspaceId === workspaceId) shown.focus();
  else asked = workspaceId;
});

/** Whether the page shows because the person came to it, and wants to type in it. It also shows by itself: when the window opens, in another workspace, or when the last tab closes. */
export const askedFor = (workspaceId: string) => asked === workspaceId;

/** While the page is there, `focus` is called each time the person asks for the new tab again. The answer ends it. */
export function whileShown(workspaceId: string, focus: () => void): () => void {
  asked = null;
  const page = { workspaceId, focus };
  shown = page;
  return () => {
    if (shown === page) shown = null;
  };
}
