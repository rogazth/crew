import type { FileProblem } from "../../lib/fileProblem";

const SAID = {
  gone: (what: string) => `This ${what} is not there`,
  folder: () => "This is a folder",
  locked: (what: string) => `Crew is not allowed to read this ${what}`,
  binary: () => "This file is not text",
  large: () => "This file is too big to open here",
  away: () => "Its machine is off",
};

/** What it says in the place of what could not be read. */
export const problemText = (problem: FileProblem, what: "file" | "folder" = "file"): string => (problem.is === "other" ? problem.said : SAID[problem.is](what));
