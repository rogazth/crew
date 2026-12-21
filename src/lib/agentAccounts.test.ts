import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderLoginEvent, ProviderLoginFlow } from "./protocol";

let emit: (event: ProviderLoginEvent, envId: string) => void = () => {};
const api = {
  providerAccounts: vi.fn(async () => []),
  providerLoginStart: vi.fn(),
  addProviderAccount: vi.fn(),
  providerLoginCode: vi.fn(),
  providerLoginCancel: vi.fn(async () => true),
  onProviderLogin: (listener: typeof emit) => {
    emit = listener;
    return () => {};
  },
};
vi.mock("./api", () => api);
const refreshProvider = vi.fn(async () => {});
vi.mock("../hooks/useProviderStatus", () => ({ refreshProvider: (...args: unknown[]) => refreshProvider(...(args as [])) }));
const openUrl = vi.fn(async () => {});
vi.mock("./host", () => ({ openUrl: (...args: unknown[]) => openUrl(...(args as [])) }));
vi.mock("../surfaces/settings/ui", () => ({ toast: () => {} }));

const { OWN_ACCOUNT, cancelLogin, closePaste, currentLogin, openLoginPage, sendCode, startLogin, typeCode } = await import("./agentAccounts");

const ENV = "local";
let n = 0;
const flowOf = (): ProviderLoginFlow => ({
  provider: "claude",
  loginId: `L${++n}`,
  userCode: "",
  verificationUrl: "https://claude.com/cai/oauth/authorize?code=true",
  takesCode: true,
  opensPage: true,
});
const login = () => currentLogin(ENV, OWN_ACCOUNT)!;
const ended = (loginId: string, phase: ProviderLoginEvent["phase"], error?: string): ProviderLoginEvent => ({
  provider: "claude",
  loginId,
  phase,
  ...(error && { error }),
});

/** A Claude sign-in waiting on its page, the code's dialog up. */
async function waiting() {
  const flow = flowOf();
  api.providerLoginStart.mockResolvedValueOnce(flow);
  await startLogin(ENV, OWN_ACCOUNT);
  await openLoginPage(ENV, OWN_ACCOUNT);
  return flow;
}

/** A call to answer by hand. */
function held<T>() {
  let settle!: { resolve: (value: T) => void; reject: (reason: unknown) => void };
  const promise = new Promise<T>((resolve, reject) => (settle = { resolve, reject }));
  return { promise, ...settle };
}

beforeEach(async () => {
  vi.useRealTimers();
  vi.clearAllMocks();
  await cancelLogin(ENV, OWN_ACCOUNT);
});

describe("pasting Claude's code back", () => {
  it("says why a refused code was refused, ready for the next, and takes a good one after", async () => {
    const flow = await waiting();
    expect(login()).toMatchObject({ phase: "waiting", pasting: true, opened: true, sending: false });

    const answer = held<void>();
    api.providerLoginCode.mockReturnValueOnce(answer.promise);
    const sent = sendCode(ENV, OWN_ACCOUNT, "abc");
    expect(login()).toMatchObject({ sending: true, code: "abc", codeError: null });
    answer.reject(new Error("That doesn't look like the full code."));
    await sent;
    expect(login()).toMatchObject({ phase: "waiting", pasting: true, sending: false, code: "abc", codeError: "That doesn't look like the full code." });

    api.providerLoginCode.mockResolvedValueOnce(undefined);
    await sendCode(ENV, OWN_ACCOUNT, "abc#def");
    expect(login()).toMatchObject({ sending: true, codeError: null });
    emit(ended(flow.loginId, "done"), ENV);
    expect(login()).toMatchObject({ phase: "done" });
  });

  it("closing the dialog while a code is checked leaves nothing stuck: it opens again on the answer", async () => {
    await waiting();
    const answer = held<void>();
    api.providerLoginCode.mockReturnValueOnce(answer.promise);
    typeCode(ENV, OWN_ACCOUNT, "abc");
    const sent = sendCode(ENV, OWN_ACCOUNT, login().code);
    closePaste(ENV, OWN_ACCOUNT);
    expect(login()).toMatchObject({ pasting: false, sending: true });
    answer.reject(new Error("That doesn't look like the full code."));
    await sent;
    await openLoginPage(ENV, OWN_ACCOUNT);
    expect(login()).toMatchObject({ pasting: true, sending: false, code: "abc", codeError: "That doesn't look like the full code." });
  });

  it("an answer to a sign-in given up on, or started again, changes nothing", async () => {
    await waiting();
    const answer = held<void>();
    api.providerLoginCode.mockReturnValueOnce(answer.promise);
    const sent = sendCode(ENV, OWN_ACCOUNT, "abc");
    await cancelLogin(ENV, OWN_ACCOUNT);
    answer.reject(new Error("That sign-in is over"));
    await sent;
    expect(currentLogin(ENV, OWN_ACCOUNT)).toBeNull();

    await waiting();
    const late = held<void>();
    api.providerLoginCode.mockReturnValueOnce(late.promise);
    const again = sendCode(ENV, OWN_ACCOUNT, "abc");
    const flow = flowOf();
    api.providerLoginStart.mockResolvedValueOnce(flow);
    await startLogin(ENV, OWN_ACCOUNT);
    late.reject(new Error("That sign-in is over"));
    await again;
    expect(login()).toMatchObject({ phase: "waiting", flow, sending: false, codeError: null, pasting: false, code: "" });
  });

  it("a code taken whose end never comes is over in time, not left checking", async () => {
    vi.useFakeTimers();
    await waiting();
    api.providerLoginCode.mockResolvedValueOnce(undefined);
    await sendCode(ENV, OWN_ACCOUNT, "abc#def");
    expect(login()).toMatchObject({ sending: true });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(login()).toMatchObject({ phase: "failed", sending: false, pasting: false });
  });

  it("a failed sign-in closes the dialog with why on the card", async () => {
    const flow = await waiting();
    api.providerLoginCode.mockResolvedValueOnce(undefined);
    await sendCode(ENV, OWN_ACCOUNT, "wrong#1");
    emit(ended(flow.loginId, "failed", "Couldn't log in: That code wasn't accepted."), ENV);
    expect(login()).toMatchObject({ phase: "failed", sending: false, pasting: false, error: "Couldn't log in: That code wasn't accepted." });
  });
});

it("a sign-in that ends after it was given up on here still shows who is signed in", async () => {
  const flow = await waiting();
  await cancelLogin(ENV, OWN_ACCOUNT);
  api.providerAccounts.mockClear();
  refreshProvider.mockClear();
  emit(ended(flow.loginId, "done"), ENV);
  expect(api.providerAccounts).toHaveBeenCalledWith(ENV, "claude", true);
  expect(refreshProvider).toHaveBeenCalledWith(ENV, "claude");
  expect(currentLogin(ENV, OWN_ACCOUNT)).toBeNull();
});
