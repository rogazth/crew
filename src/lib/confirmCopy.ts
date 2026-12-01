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
  // What the workspace says is for everyone in it, and the title says so: it is where the user can tell it went to the wrong place.
  if (confirm.kind === "workspaceDescription") return { title: "Wants to change the workspace's description", keep: "Keep as is", make: "Change" };
  if (confirm.kind === "workspaceRules") {
    switch (confirm.action) {
      case "edit":
        return { title: "Wants to change a workspace rule", keep: "Keep as is", make: "Change" };
      case "remove":
        return { title: "Wants to remove a workspace rule", keep: "Keep", make: "Remove" };
      default:
        return { title: "Wants to save a rule for the whole workspace", keep: "Don't save", make: "Save" };
    }
  }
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
      if (confirm.kind === "workspaceDescription") return `Workspace description changed: ${body}`;
      if (confirm.kind === "workspaceRules") {
        if (confirm.action === "edit") return `Workspace rule changed: ${body}`;
        if (confirm.action === "remove") return `Removed from the workspace rules: ${clip(confirm.before)}`;
        return `Saved for the whole workspace: ${body}`;
      }
      if (confirm.action === "edit") return `Memory changed: ${body}`;
      if (confirm.action === "remove") return `Forgotten: ${clip(confirm.before)}`;
      return `Saved to memory: ${body}`;
    case "declined":
      if (confirm.kind === "description" || confirm.kind === "workspaceDescription") return "Kept as is";
      if (confirm.kind === "workspaceRules") return confirm.action === "remove" ? "Kept in the workspace rules" : `Not saved: ${body}`;
      return confirm.action === "remove" ? "Kept in memory" : `Not saved: ${body}`;
    case "stale":
      return "Not applied: it changed before you answered";
    case "replaced":
      return "Replaced by a newer request";
  }
}

export const isPendingConfirm = (confirm: BlockConfirm | undefined): confirm is BlockConfirm & { state: Extract<ConfirmState, "pending"> } =>
  confirm?.state === "pending";
