import type { TailscaleStep } from "../../../lib/protocol";
import type { TailscaleLack } from "../../../state/tailscaleHere";
import { allowTailscale, installTailscale, signInToTailscale } from "../../../state/tailscaleSetup";

export type Lack = Exclude<TailscaleLack, "nothing">;

/** What is pressed for it now. */
export function pressOf(lack: Lack, step: TailscaleStep | null, problem: string | null): { words: string; go: () => unknown } {
  if (step?.kind === "permission" && step.ask !== "terminal") return { words: `Let ${step.user} change it too`, go: allowTailscale };
  if (step?.kind === "installer") return { words: "Open the installer again", go: installTailscale };
  const go = lack === "missing" ? installTailscale : signInToTailscale;
  if (problem && !step) return { words: "Try again", go };
  return { words: lack === "missing" ? "Install Tailscale" : "Sign in to Tailscale", go };
}

/** It waits for the person in a page or a window that opened, which can be opened again. */
export const isOutside = (step: TailscaleStep | null) => step?.kind === "installer" || step?.kind === "signIn";
/** It waits for the person to press. */
export const isAsking = (step: TailscaleStep | null) => step?.kind === "permission" && step.ask !== "terminal";

/** What is awaited now, in the button's place. No step: it was only just pressed, or its page opened, on a computer that can't be asked how it goes. */
export function waitOf(lack: Lack, step: TailscaleStep | null, asked: boolean): { text: string; part?: number | null } {
  switch (step?.kind) {
    case undefined:
      if (!asked) return { text: "Waiting for Tailscale" };
      return { text: lack === "missing" ? "Downloading" : "Connecting" };
    case "downloading":
      return { text: "Downloading", part: step.percent === null ? null : step.percent / 100 };
    case "installer":
      return { text: "Continue in the installer that opened" };
    case "installing":
      // The one password is for both.
      return { text: step.asks ? "Enter your password to install and manage it" : "Installing" };
    case "command":
      return { text: "Run this in a terminal" };
    case "allowing":
      return { text: "Allow Tailscale in System Settings" };
    case "permission":
      if (step.ask === "terminal") return { text: "Run this once, as an administrator" };
      return { text: step.ask === "dialog" ? "Enter your password to change it" : "Connecting" };
    case "connecting":
      return { text: "Connecting" };
    case "signIn":
      return { text: "Waiting for you to sign in" };
  }
}

/** Until then it can be left: what an administrator installs goes on to its end, and a sign in is left by not doing it. */
export const canLeave = ({ kind }: TailscaleStep) => kind === "downloading" || kind === "installer" || kind === "command" || kind === "allowing" || kind === "permission";
