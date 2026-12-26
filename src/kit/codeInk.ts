import { useEffect, useRef, useState } from "react";
import type { Inked } from "../lib/highlight";
import { useNear } from "./useNear";
import "./code.css";

/** What was read, and its stretches: those with no colour have no class. */
export type Reading = { of: string; parts: Inked[] };

/** Longer than this a block of a chat stays plain. */
const MOST = 30_000;
/** A block that is still being written is coloured once no more of it comes for this long. */
const REST_MS = 400;

/**
 * The colours of a block of code, once it is near the screen: the text is there before them, and they change no size. `open`: more of it
 * may be coming. The ref goes on the block.
 */
export function useCodeInk(text: string, language: string, open: boolean) {
  // A long answer is one row of the chat with many blocks in it.
  const [near, seen] = useNear(true);
  const element = useRef<Element | null>(null);
  const block = (node: Element | null) => {
    element.current = node;
    return seen(node);
  };
  const [read, setRead] = useState<Reading | null>(null);

  useEffect(() => {
    if (!near || !language || text.length > MOST || read?.of === text) return;
    let over = false;
    let wait: (() => void) | undefined;
    // Its letters go into other nodes, which drops what is selected in them: they wait for that.
    const colour = (parts: Inked[]) => {
      wait = () => {
        const chosen = getSelection();
        if (over || (parts.length > 0 && element.current && chosen && !chosen.isCollapsed && chosen.containsNode(element.current, true))) return;
        document.removeEventListener("selectionchange", wait!);
        setRead({ of: text, parts });
      };
      document.addEventListener("selectionchange", wait);
      wait();
    };
    const timer = setTimeout(
      // Away from what serves it, it is plain, and asked for again the next time it comes near.
      () => void partsOf(text, language).then((parts) => !over && colour(parts), () => {}),
      open ? REST_MS : 0,
    );
    return () => {
      over = true;
      clearTimeout(timer);
      if (wait) document.removeEventListener("selectionchange", wait);
    };
  }, [near, text, language, open, read]);

  // What was added after it was read is plain until it is read again.
  return [block, read && read.parts.length > 0 && text.startsWith(read.of) ? read : null] as const;
}

async function partsOf(text: string, language: string): Promise<Inked[]> {
  const { highlight } = await import("../lib/highlight");
  const lines = await highlight(text, language);
  const parts: Inked[] = [];
  // One stretch for what follows in the same colour: fewer elements.
  const add = (words: string, className: string) => {
    const last = parts.at(-1);
    if (last && (last.className === className || (!className && !words.trim()))) last.text += words;
    else parts.push({ text: words, className });
  };
  lines?.forEach((line, at) => {
    if (at > 0) add("\n", "");
    for (const part of line) add(part.text, part.className);
  });
  // With no colour there is nothing to change on screen.
  return parts.some((part) => part.className) ? parts : [];
}
