import type { IconName } from "../../../kit/Icon";
import type { AskKind } from "../../../lib/askView";

export const ASK_ICONS: Record<AskKind, IconName> = {
  command: "command",
  edit: "edit",
  file: "file",
  search: "search",
  web: "web",
  connector: "connectors",
  agent: "bot",
  plan: "tasks",
  access: "folder",
  rule: "rules",
  asks: "asks",
  tool: "tool",
};
