import { isBot, canRepeat } from "../../../state/newRoutines";

const ADDS = [
  { what: "files", name: "Attach files", icon: "attach" },
  { what: "@", name: "Mention", icon: "mention" },
  { what: "/", name: "Use a skill", icon: "skill" },
  { what: "routine", name: "New routine", icon: "routines" },
] as const;

export type Added = (typeof ADDS)[number]["what"];

/** What + adds to this chat. */
export const addsIn = (sessionId: string) => ADDS.filter(({ what }) => (what === "routine" ? canRepeat(sessionId) : what !== "/" || !isBot(sessionId)));
