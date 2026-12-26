import type { FilePlace } from "../lib/filePlace";
import type { Shape } from "../lib/fileText";
import { shelf } from "../lib/shelf";

/**
 * What is written over a file and not saved. `from`: what tells the text it was written over (lib/fileText.ts). `sent`: the same of what was sent to be
 * saved with no answer yet: found on the disk, it is the person's own.
 */
export type Written = { at?: FilePlace; text: string; shape: Shape; from: string; sent?: string[]; selection: unknown; history: unknown };

/** This says which files have something unsaved, too: two places could say two things, and localStorage has room for little. */
export const written = shelf<Written>("crew:file-edits");
