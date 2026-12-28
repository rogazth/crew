import type { ProviderAccount, ProviderFlow } from "../../../state/providerAccounts";

const FLOW_WORDS: Record<ProviderFlow["stage"], string> = {
  opening: "Opening its page",
  waiting: "Finish in your browser",
  landing: "Signing in",
  code: "Asks for a code",
  key: "Asks for a key",
  failed: "Could not sign in",
};

/** How it goes, or why it did not. */
export const flowSays = (flow: ProviderFlow): string => (flow.stage === "failed" && flow.problem) || FLOW_WORDS[flow.stage];

/** Who an account is. Some providers never say. */
export const whoOf = ({ who }: ProviderAccount) => who ?? "Signed in";
