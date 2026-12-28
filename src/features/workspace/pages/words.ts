import { LOCAL } from "../../../lib/client/registry";
import { machineName } from "../../../state/machines";

/** What letting go of a folder does, wherever it adds one. */
export const DROP_FOLDER = { as: "all", art: "folder", says: "Drop the folder to link it" } as const;

/** Asked where a workspace is described, as it is made and in its settings. */
export const ABOUT = "Explain the work in your own words";

/** The choice of a repository, of any git. It is copied from there, so it is not linked, as a folder is. */
export const REPOSITORY = "Add a repository";

/** The choice of a folder, said alike wherever one is added. */
export const folderWords = (envId: string): string => `Link a folder${envId === LOCAL ? "" : ` on ${machineName(envId)}`}`;
