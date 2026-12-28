import { kindOf } from "../lib/library";
import { Markdown } from "./Markdown";

/** What a file says, whole, by its kind: a page, or its lines as they are. */
export function FileWords({ name, words }: { name: string; words: string }) {
  return kindOf(name) === "code" ? <pre className="overflow-x-auto font-mono text-small leading-5">{words}</pre> : <Markdown text={words} />;
}
