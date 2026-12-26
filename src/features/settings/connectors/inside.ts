import { goInSettings } from "../../../state/settings";

/** What is open inside, when it is not a connector by its key. */
export const OWN = "own";
export const AGENTS = "agents:";

export const back = () => ({ name: "Connectors", go: () => goInSettings(null) });
