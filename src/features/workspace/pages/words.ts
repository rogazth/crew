import { LOCAL } from "../../../lib/client/registry";
import { machineName } from "../../../state/machines";

/** The choice of a folder, said alike wherever one is added. */
export const folderWords = (envId: string): string => `A folder on ${envId === LOCAL ? "this computer" : machineName(envId)}`;
