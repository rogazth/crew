import { create } from "zustand";
import { client } from "../lib/client";
import { envOfSession } from "../lib/client/registry";
import type { BotRules, BotRulesSave, Rule } from "../lib/protocol";
import { reloader } from "../lib/reloader";
import { attemptsIn } from "./attempts";
import { whileShown } from "./botReader";

type Memory = {
  /** What each bot remembers, in the order it was written. Missing until it is read. */
  rules: Record<string, Rule[]>;
  /** The bots whose memory could not be read, with nothing of it here. */
  failed: Record<string, boolean>;
  /** What went wrong with what was last done, by bot. */
  problems: Record<string, string>;
};

export const useMemory = create<Memory>()(() => ({ rules: {}, failed: {}, problems: {} }));
const { attempt, forget } = attemptsIn(useMemory);

const put = (id: string, rules: Rule[]) => useMemory.setState((state) => ({ rules: { ...state.rules, [id]: rules }, failed: { ...state.failed, [id]: false } }));

export const watchMemory = (id: string) =>
  whileShown(
    id,
    reloader(() => client.request<BotRules>("bot_rules_get", { id }, envOfSession(id)), {
      loaded: ({ rules }) => put(id, rules),
      failed: () => useMemory.getState().rules[id] || useMemory.setState((state) => ({ failed: { ...state.failed, [id]: true } })),
    }),
  );

/** Each change is by the id of what it changes, so what the bot writes meanwhile stays. Whether it was kept. */
const save = (id: string, change: Partial<BotRulesSave>) =>
  attempt(id, async () => {
    const { rules } = await client.request<BotRules>("bot_rules_save", { id, add: [], edit: [], remove: [], ...change }, envOfSession(id));
    put(id, rules);
  });

export const remember = (id: string, body: string) => save(id, { add: [body] });
export const correct = (id: string, rule: string, body: string) => save(id, { edit: [{ id: rule, body }] });
export const forgetRule = (id: string, rule: string) => save(id, { remove: [rule] });
/** It can change or forget what it learned by itself, and never what the person told it: this makes it theirs. */
export const keepForGood = (id: string, rule: string) => save(id, { own: [rule] });
/** What went wrong is said no more. */
export const letProblemGo = forget;
