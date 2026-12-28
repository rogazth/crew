import { plainLetters } from "./plainText";

/** What a workspace is drawn with. */
export type WorkspaceLook = {
  id: string;
  name: string;
  home: boolean;
  /** Its image, as a data URL; none for its house or its initials. */
  image: string | null;
  /** The image is one the person brought, not the logo of its repository. */
  photo: boolean;
};

/** One of those to choose from. */
export type WorkspaceRow = WorkspaceLook & {
  /** Where it is, when another has its name. */
  place?: string | undefined;
};

export const ALL_WORKSPACES = "All workspaces";

/** Whether each word that is typed is in what is said, in any order. */
export function hasWords(said: string, query: string): boolean {
  const text = plainLetters(said);
  return plainLetters(query)
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/** Those a name, or where they are, answers for. */
export const findWorkspaces = (rows: readonly WorkspaceRow[], query: string): WorkspaceRow[] => rows.filter(({ name, place }) => hasWords(`${name} ${place ?? ""}`, query));

/** What is chosen once one is pressed; null is every one. Without one of them they are the `known` others; and with the last one it is not every one
 *  again, which has those to come too. */
export function flipWorkspace(chosen: readonly string[] | null, id: string | null, known: readonly { id: string }[]): string[] | null {
  if (id === null) return chosen === null ? [] : null;
  if (chosen === null) return known.map((one) => one.id).filter((other) => other !== id);
  return chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id];
}

/** The workspaces something is for. Those this window does not know are not counted. */
export function placesSaid(chosen: readonly string[] | null, known: readonly { id: string; name: string }[]): string {
  if (chosen === null) return ALL_WORKSPACES;
  const named = known.filter(({ id }) => chosen.includes(id));
  return named.length === 0 ? "No workspace" : named.length === 1 ? named[0]!.name : `${named.length} workspaces`;
}
