import type { TailscaleStep } from "../../../lib/protocol";
import type { TailscaleLack } from "../../../state/tailscaleHere";
import { allowTailscale, installTailscale, signInToTailscale } from "../../../state/tailscaleSetup";

export type Lack = Exclude<TailscaleLack, "nothing">;

/** What is pressed for it now. */
export function pressOf(lack: Lack, step: TailscaleStep | null, problem: string | null): { words: string; go: () => unknown } {
  if (step?.kind === "permission" && step.ask !== "terminal") return { words: `Let ${step.user} change it too`, go: allowTailscale };
  const go = lack === "missing" ? installTailscale : signInToTailscale;
  if (problem && !step) return { words: "Try again", go };
  return { words: lack === "missing" ? "Install Tailscale" : "Sign in to Tailscale", go };
}

/** It waits for the person in a page or a window that opened, which can be opened again. */
export const isOutside = (step: TailscaleStep | null) => step?.kind === "installer" || step?.kind === "signIn";
/** It waits for the person to press. */
export const isAsking = (step: TailscaleStep | null) => step?.kind === "permission" && step.ask !== "terminal";

/** What the button doesn't say of it. */
export function saysOf(step: TailscaleStep): string | null {
  switch (step.kind) {
    case "downloading":
      return step.percent === null ? "Downloading" : `Downloading, ${step.percent}%`;
    case "installer":
      return "Continue in the installer that opened";
    case "installing":
      return step.asks ? "It asks for your password, to install Tailscale and let you change it" : "Installing";
    case "command":
      return "Run this in a terminal:";
    case "allowing":
      return "Allow Tailscale in System Settings when macOS asks";
    case "permission":
      return step.ask === "terminal" ? "Only an administrator can change Tailscale. Run this once:" : "Only an administrator can change Tailscale on this computer";
    case "connecting":
    case "signIn":
      return null;
  }
}

/** Until then it can be left: what an administrator installs goes on to its end, and a sign in is left by not doing it. */
export const canLeave = ({ kind }: TailscaleStep) => kind === "downloading" || kind === "installer" || kind === "command" || kind === "allowing" || kind === "permission";
