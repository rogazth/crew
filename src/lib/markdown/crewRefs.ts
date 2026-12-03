import type { Parent, Root } from "mdast";
import { crewIdOf } from "../crewRefs";

/**
 * `[@Name](crew:id)`: the link marks itself with `data-crew-ref` (the id) and points nowhere, so the chat's
 * link draws the chip and the sanitizer, which keeps only web-like targets, has nothing to strip.
 */
export function remarkCrewRefs() {
  return (tree: Root) => mark(tree);
}

function mark(node: Parent) {
  for (const child of node.children) {
    if (child.type === "link") {
      const id = crewIdOf(child.url);
      if (id !== null) {
        child.url = "#crew-ref";
        child.data = { ...child.data, hProperties: { ...(child.data?.hProperties ?? {}), dataCrewRef: id } };
      }
    }
    if ("children" in child) mark(child);
  }
}
