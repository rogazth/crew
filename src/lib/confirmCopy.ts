import type { BlockConfirm, ConfirmState } from "./protocol";

/**
 * What the window says about a card, drawn from its fields: the block's own
 * `text` is for a model that reads the session, and says "the user".
 */
export type ConfirmCopy = {
  title: string;
  /** The button that leaves things as they are, and the one that makes the change. */
  keep: string;
  make: string;
};

export function confirmCopy(confirm: BlockConfirm): ConfirmCopy {
  if (confirm.kind === "description") return { title: "Wants to change its description", keep: "Keep as is", make: "Change" };
  switch (confirm.action) {
    case "edit":
      return { title: "Wants to change a memory", keep: "Keep as is", make: "Change" };
    case "remove":
      return { title: "Wants to forget this", keep: "Keep", make: "Forget" };
    default:
      return { title: "Wants to remember this", keep: "Don't save", make: "Save" };
  }
}

const clip = (text: string | undefined, max = 120) => {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** The line a settled card leaves in the chat. */
export function settledLine(confirm: BlockConfirm): string {
  const body = clip(confirm.body);
  switch (confirm.state) {
    case "pending":
      return confirmCopy(confirm).title;
    case "applied":
      if (confirm.kind === "description") return "Description changed";
      if (confirm.action === "edit") return `Memory changed: ${body}`;
      if (confirm.action === "remove") return `Forgotten: ${clip(confirm.before)}`;
      return `Saved to memory: ${body}`;
    case "declined":
      if (confirm.kind === "description") return "Kept as is";
      return confirm.action === "remove" ? "Kept in memory" : `Not saved: ${body}`;
    case "stale":
      return "Not applied: it changed before you answered";
    case "replaced":
      return "Replaced by a newer request";
  }
}

export const isPendingConfirm = (confirm: BlockConfirm | undefined): confirm is BlockConfirm & { state: Extract<ConfirmState, "pending"> } =>
  confirm?.state === "pending";
