import { useEffect } from "react";
import { create } from "zustand";
import { client } from "../lib/client";
import type { WorkspaceChanged, WorkspaceProfile, WorkspaceProfileSave } from "../lib/protocol";

type Read = WorkspaceProfile | "failed";

/** What the person wrote about each workspace, for everyone who works in it. None until it is read. */
const useProfiles = create<Record<string, Read>>()(() => ({}));

export const useProfile = (workspaceId: string): Read | undefined => useProfiles((state) => state[workspaceId]);

const turns = new Map<string, number>();
const turnOf = (id: string) => {
  const turn = (turns.get(id) ?? 0) + 1;
  turns.set(id, turn);
  return turn;
};

export async function readProfile(id: string) {
  const turn = turnOf(id);
  const read = await client.request<WorkspaceProfile>("workspace_profile_get", { id }).catch(() => null);
  // What was saved meanwhile is newer.
  if (turns.get(id) !== turn) return;
  if (read) useProfiles.setState({ [id]: read });
  else if (typeof useProfiles.getState()[id] !== "object") useProfiles.setState({ [id]: "failed" });
}

/** Reads it while it shows, and again whenever it changes: an agent writes a rule when it is asked to. */
export function useWatchedProfile(id: string) {
  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup -- it is: every one in `stops` is called
  useEffect(() => {
    const read = () => void readProfile(id);
    read();
    const stops = [client.on("workspace-changed", (payload) => (payload as WorkspaceChanged).workspaceId === id && read()), client.onReconnect(read)];
    return () => stops.forEach((stop) => stop());
  }, [id]);
  return useProfile(id);
}

/** A rule as crewd keeps it: one line. */
export const tidyRule = (rule: string): string => rule.split(/\s+/).filter(Boolean).join(" ");

export async function saveProfile(id: string, change: Partial<Omit<WorkspaceProfileSave, "id">>, envId?: string) {
  const saved = await client.request<WorkspaceProfile>("workspace_profile_save", { id, add: [], edit: [], remove: [], ...change }, envId);
  turnOf(id);
  useProfiles.setState({ [id]: saved });
}
