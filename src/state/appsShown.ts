import { useFlows } from "./connecting";
import { listNow, useConnectorList, watchConnectorList } from "./connectorList";
import { readConnectors } from "./connectors";

let watched: { envId: string; stop: () => void } | null = null;
let shown = false;
let listening = false;

const isGoing = () => Object.values(useFlows.getState()).some(({ stage }) => stage === "opening" || stage === "waiting" || stage === "landing");
function rest() {
  if (!watched || shown || isGoing()) return;
  const { envId, stop } = watched;
  watched = null;
  stop();
  void readConnectors(envId);
}

/** While the apps are shown in a chat, and until what was begun there ends, the list of what is connected is kept. The answer says they are not shown any more. */
export function showApps(envId: string): () => void {
  if (!listening) useFlows.subscribe(rest);
  listening = true;
  watched?.stop();
  watched = { envId, stop: watchConnectorList(envId, true) };
  shown = true;
  return () => {
    shown = false;
    rest();
  };
}

/** Whether something can be connected, once whoever keeps the list has answered. */
export const whenListed = (): Promise<boolean> =>
  new Promise((done) => {
    const { state } = listNow();
    if (state !== "loading") return done(state === "ready");
    const stop = useConnectorList.subscribe(({ state }) => {
      if (state === "loading") return;
      stop();
      done(state === "ready");
    });
  });
