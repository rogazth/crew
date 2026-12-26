/**
 * One document of a page. An address says where a page is as the browser last heard, and the page may be somewhere else by the time a
 * command gets to it. So nothing is done to a page: it is done in a document whose origin was looked at, by a handle to that document's
 * own global object, which means nothing in any other and none at all in another process. What is read comes back only if the document is
 * still the one there.
 */

import { randomUUID } from "node:crypto";
import { Script } from "node:vm";
import { siteOfPage, type Place } from "../../src/lib/browser/site";
import type { Page } from "./agent-tools";

export type May = (place: Place) => boolean;

/** The page went to a site the agent has no leave for, or to a document nobody can say whose it is. */
export const elsewhere = (place: Place) => {
  const site = siteOfPage(place);
  return site
    ? `The page is on ${site} now, which the user has not let you use: your next call there asks them.`
    : "The page is blank, or did not load, and shows nothing of any site. Go somewhere with browser_navigate.";
};
export const MOVED = "The page went on to another document while this ran, so nothing it said is given to you. Take a new snapshot.";

/** What the browser says of a handle whose document is gone, or of a promise that was waited on in it. */
const GONE = /Cannot find context|navigated or closed|context was destroyed|Promise was collected|Argument should belong|Cannot find object/i;

type Frame = { id: string; loaderId: string; url: string; unreachableUrl?: string };
export type Doc = { loader: string; place: Place; self: string };
export type Answer = { result: { type?: string; value?: unknown; description?: string; objectId?: string }; exceptionDetails?: { text: string; exception?: { description?: string } } };

export function documentsOf(page: Pick<Page, "send">, may: May) {
  let held: Doc | null = null;

  const frameNow = async (): Promise<Frame> => {
    const { frameTree } = await page.send<{ frameTree?: { frame?: Partial<Frame> } }>("Page.getFrameTree");
    const { id = "", loaderId, url = "", unreachableUrl } = frameTree?.frame ?? {};
    if (!loaderId) throw new Error(MOVED);
    return { id, loaderId, url: unreachableUrl ?? url };
  };

  /** The origin a document has from whoever opened it. Asked in a world of Crew's own: in the page's, a script can say what it likes. */
  const inherited = async (frameId: string): Promise<string> => {
    const { executionContextId } = await page.send<{ executionContextId: number }>("Page.createIsolatedWorld", { frameId, worldName: "crew" });
    const { result } = await page.send<Answer>("Runtime.evaluate", { expression: "self.origin", contextId: executionContextId, returnByValue: true });
    return typeof result.value === "string" ? result.value : "null";
  };

  /** The document that is there now, if the agent may use it. */
  const enter = async (): Promise<Doc> => {
    for (let tries = 0; tries < 5; tries++) {
      const frame = await frameNow();
      if (held?.loader !== frame.loaderId) {
        const found = await look(frame).catch((error: unknown) => {
          if (error instanceof Error && GONE.test(error.message)) return null;
          throw error;
        });
        // What was found between two looks at the same document is that document's.
        if (!found || (await frameNow()).loaderId !== frame.loaderId) continue;
        held = found;
      }
      if (!may(held.place)) throw new Error(elsewhere(held.place));
      return held;
    }
    throw new Error(MOVED);
  };
  const look = async ({ id, loaderId, url }: Frame): Promise<Doc> => {
    const { result } = await page.send<Answer>("Runtime.evaluate", { expression: "this" });
    if (!result.objectId) throw new Error(MOVED);
    const origin = /^https?:/i.test(url) ? new URL(url).origin : await inherited(id);
    return { loader: loaderId, place: { url, origin }, self: result.objectId };
  };

  /** What was read in `doc`, unless another came up before it was here. */
  const still = async (doc: Doc): Promise<void> => {
    if ((await frameNow()).loaderId !== doc.loader) throw new Error(MOVED);
  };
  const bound = async <T>(work: Promise<T>): Promise<T> =>
    work.catch((error: unknown) => {
      throw error instanceof Error && GONE.test(error.message) ? new Error(MOVED) : error;
    });

  /** Calls `fn` on something of that document: its global object, or a node of it. */
  const callOn = (objectId: string, fn: string, args: unknown[] = [], more: Record<string, unknown> = {}): Promise<Answer> =>
    bound(page.send<Answer>("Runtime.callFunctionOn", { objectId, functionDeclaration: fn, arguments: args.map((value) => ({ value })), returnByValue: true, ...more }));

  return {
    enter,
    still,
    callOn,
    /** A command that names no document, asked of this one. */
    read: async <T>(doc: Doc, work: () => Promise<T>): Promise<T> => {
      await still(doc);
      const answer = await work();
      await still(doc);
      return answer;
    },
    /** An element of the document, by the number it has there: in another the same number is another. */
    node: async (doc: Doc, backendNodeId: number): Promise<string> => {
      const { object } = await page.send<{ object: { objectId: string } }>("DOM.resolveNode", { backendNodeId });
      await still(doc);
      return object.objectId;
    },
    /**
     * Runs a script in the document and in no other. Chromium takes one by context only while the page can tell that it is watched, so
     * the script looks for a mark that was left there: a name nobody knows, put by a handle. It has to be a whole script by itself, or
     * it could close the block that looks.
     */
    run: async (doc: Doc, source: string): Promise<Answer> => {
      new Script(source);
      const mark = JSON.stringify(`crew-${randomUUID()}`);
      const left = await callOn(doc.self, `function () { Object.defineProperty(this, ${mark}, { value: true, configurable: true }); }`);
      if (left.exceptionDetails) throw new Error(left.exceptionDetails.text);
      const answer = await bound(page.send<Answer>("Runtime.evaluate", { expression: `if (this[${mark}] === true && delete this[${mark}]) {\n${source}\n} else ${mark}`, awaitPromise: true, returnByValue: true, userGesture: true }));
      if (JSON.stringify(answer.result.value) === mark) throw new Error(MOVED);
      await still(doc);
      return answer;
    },
  };
}

export type Documents = ReturnType<typeof documentsOf>;
