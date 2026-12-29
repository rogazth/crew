import { useState } from "react";
import { Checkbox } from "../../../kit/Checkbox";
import type { Block } from "../../../lib/blocks";
import { permissionView } from "../../../lib/permission";
import { alwaysText } from "../../../lib/remember";
import type { Reply } from "../../../state/asks";
import { AskBody } from "./AskBody";
import { AskCard, type AskCardProps } from "./AskCard";
import { ASK_ICONS } from "./icons";

export type AskProps = { block: Block; problem: string | undefined; onReply: (reply: Reply) => void; card?: Pick<AskCardProps, "from" | "early"> };

/** Leave to do something. */
export function Permission({ block, problem, onReply, card }: AskProps) {
  const [always, setAlways] = useState(false);
  const { kind, title, line, body, facts, prose } = permissionView(block);
  return (
    <AskCard
      {...card}
      icon={ASK_ICONS[kind]}
      title={title}
      line={line}
      problem={problem}
      // Without a rule to remember, there is nothing to offer.
      aside={
        block.approval?.always !== false && (
          <Checkbox on={always} onChange={setAlways}>
            {alwaysText(block.approval?.remember, { body, facts })}
          </Checkbox>
        )
      }
      no={{ word: "Deny", act: () => onReply({ decision: "deny" }) }}
      yes={{ word: "Allow", act: () => onReply({ decision: always ? "always" : "allow" }) }}
    >
      <AskBody kind={kind} body={body} facts={facts} prose={prose} />
    </AskCard>
  );
}
