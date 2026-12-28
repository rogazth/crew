import { useSyncExternalStore } from "react";
import { actorOf } from "../lib/client/acting";
import { envsOf, knows, LOCAL, subscribeLinks } from "../lib/client/registry";
import { PRETENDS } from "../lib/pretend";
import { PLACES, type Place } from "./tabs";

/*
 * What is offered of each machine: its Crew may be from before something could
 * be asked of it. What it has not is not on screen, and nothing says so.
 */

/** Whether a machine does what that method is for, or it is acted out. */
export const can = (method: string, envId: string): boolean => actorOf(method) !== undefined || knows(envId, method);
export const useCan = (method: string, envId: string): boolean => useSyncExternalStore(subscribeLinks, () => can(method, envId));

/** Whether some machine of the workspace does. */
const canIn = (method: string, workspaceId: string): boolean => envsOf(workspaceId).some((envId) => can(method, envId));

const hasLibrary = (workspaceId: string): boolean => canIn("library_workspace", workspaceId);
export const useHasLibrary = (workspaceId: string): boolean => useSyncExternalStore(subscribeLinks, () => hasLibrary(workspaceId));

const among = (library: boolean): readonly Place[] => (library ? PLACES : PLACES.filter((place) => place !== "library"));
/** The places a workspace has: no Library where no machine of its keeps one. */
export const placesIn = (workspaceId: string) => among(hasLibrary(workspaceId));
export const usePlacesIn = (workspaceId: string) => among(useHasLibrary(workspaceId));

/** The dialog is there while it is designed, whatever this computer runs. */
export const canMakeWorkspace = (): boolean => PRETENDS || can("workspace_create_new", LOCAL);
export const useCanMakeWorkspace = (): boolean => useSyncExternalStore(subscribeLinks, canMakeWorkspace);
