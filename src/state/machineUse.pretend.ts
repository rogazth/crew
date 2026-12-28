import type { StoreApi } from "zustand";
import { LOCAL } from "../lib/client/registry";
import type { Disk, useMachineUse } from "./machineUse";

/** Acted out: what a machine's disk has, which no crewd reads yet. Each machine has always the same. */
const GB = 1024 ** 3;
const DISKS: readonly Disk[] = [
  { used: 236 * GB, total: 256 * GB },
  { used: 640 * GB, total: 1024 * GB },
  { used: 88 * GB, total: 512 * GB },
];
const OWN: Disk = { used: 212 * GB, total: 512 * GB };

const diskOf = (envId: string): Disk => (envId === LOCAL ? OWN : DISKS[[...envId].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % DISKS.length]!);

export const begin = ({ setState }: Pick<StoreApi<ReturnType<typeof useMachineUse.getState>>, "setState">) => setState({ diskOf });
