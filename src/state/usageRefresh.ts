import { client } from "../lib/client";
import { envsOf } from "../lib/client/registry";
import type { UsageSnapshot } from "../lib/protocol";
import { ACTED, usePlans } from "./plans";
import { useProviderUse } from "./providerUse";

/** Past this, opening Usage asks the machine again. Five minutes. */
const OLD_MS = 5 * 60 * 1000;

type Snap = { envIds: readonly string[]; readings: readonly { updatedAt: number }[]; loaded: boolean };

/** Views that are open. While any is, a refresh is not asked for again. */
let held = 0;
/** This opening already asked. A later reading, or the other view, does not ask again. */
let asked = false;
let going = false;
let resetTimer: ReturnType<typeof setTimeout> | undefined;

const remember = (envId: string, snapshot: UsageSnapshot) => {
  const readings = snapshot.readings;
  if (JSON.stringify(usePlans.getState()[envId]) !== JSON.stringify(readings)) usePlans.setState({ [envId]: readings });
  useProviderUse.setState({ [envId]: snapshot });
};

function armReset() {
  if (resetTimer !== undefined) return;
  resetTimer = setTimeout(() => {
    resetTimer = undefined;
    if (held > 0) return;
    if (going) {
      armReset();
      return;
    }
    asked = false;
  }, 0);
}

async function ask(envIds: readonly string[]) {
  going = true;
  try {
    await Promise.all(
      envIds.map((envId) =>
        client.request<UsageSnapshot>("usage_read", { refresh: true }, envId).then(
          (snapshot) => remember(envId, snapshot),
          () => undefined,
        ),
      ),
    );
  } finally {
    going = false;
    if (held === 0) armReset();
  }
}

function consider(snap: Snap) {
  if (held === 0 || asked || going || !snap.loaded || snap.envIds.length === 0) return;
  const oldest = snap.readings.reduce((min, one) => Math.min(min, one.updatedAt), Number.POSITIVE_INFINITY);
  if (!(Date.now() - oldest > OLD_MS)) return;
  asked = true;
  void ask(snap.envIds);
}

/** Shows what is saved at once. If the oldest reading is past five minutes, asks once for a fresh one. */
function watchFresh(read: () => Snap): () => void {
  held += 1;
  if (resetTimer !== undefined) {
    clearTimeout(resetTimer);
    resetTimer = undefined;
  }
  const look = () => consider(read());
  const stopPlans = usePlans.subscribe(look);
  const stopUse = useProviderUse.subscribe(look);
  look();
  let letGo = false;
  return () => {
    if (letGo) return;
    letGo = true;
    stopPlans();
    stopUse();
    held -= 1;
    if (held === 0) armReset();
  };
}

function plansSnap(workspaceId: string): Snap {
  const envIds = envsOf(workspaceId);
  const state = usePlans.getState();
  // Acted plans are not a reading a machine saved: only those can be old.
  return { envIds, readings: envIds.flatMap((id) => state[id] ?? []), loaded: envIds.some((id) => state[id] !== undefined) };
}

function settingsSnap(): Snap {
  const state = useProviderUse.getState();
  const envIds = Object.keys(state).filter((id) => id !== ACTED);
  return { envIds, readings: envIds.flatMap((id) => state[id]?.readings ?? []), loaded: envIds.length > 0 };
}

/** While the usage popover is open. */
export function watchPopoverFresh(workspaceId: string): () => void {
  return watchFresh(() => plansSnap(workspaceId));
}

/** While Settings > Usage is open. */
export function watchSettingsFresh(): () => void {
  return watchFresh(settingsSnap);
}
