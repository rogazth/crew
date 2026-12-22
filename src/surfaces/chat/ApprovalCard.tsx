import { lazy, memo, Suspense, useContext, useMemo } from "react";
import { Button } from "../../chrome/kit";
import { describeApproval } from "../../lib/approvals";
import type { ApprovalDecision, Block } from "../../lib/blocks";
import { approvalIcon } from "./approvalIcon";
import { ApprovalTitle } from "./ApprovalTitle";
import { approvalBy } from "../../lib/transcriptRows";
import { AlwaysAllow } from "./context";

/** The diff renderer is ~300 kB and most turns never raise a card; it loads with the first one. */
const ApprovalBody = lazy(() => import("./ApprovalBody").then((m) => ({ default: m.ApprovalBody })));

type Props = {
  block: Block;
  onApprove: (requestId: number, decision: ApprovalDecision) => void;
};

/**
 * The call, shown as what it will do: a diff for an edit, the command for a
 * shell call, the raw input for anything else. Answered with a click only.
 */
export const ApprovalCard = memo(function ApprovalCard({ block, onApprove }: Props) {
  const approval = block.approval;
  const requestId = approval?.requestId;
  const name = approval?.name ?? "";
  const input = approval?.input;
  // `false`: the agent has no rule to remember for this call.
  const always = useContext(AlwaysAllow) && approval?.always !== false;
  const view = useMemo(() => describeApproval(name, input, block.text), [name, input, block.text]);
  const Icon = approvalIcon(view);

  if (requestId == null) return null;

  return (
    <div className="crew-card my-2" data-approval-card>
      {/* The answer sits beside the question, as a page's header holds its button. */}
      <div className="flex items-center gap-2.5">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-warning/15 text-warning">
          <Icon className="size-4" />
        </span>
        <ApprovalTitle view={view} passed={approvalBy(block).passedBy ? { by: approvalBy(block).passedBy!, why: approvalBy(block).passedWhy } : undefined} />
        <span className="flex shrink-0 items-center gap-1.5">
          <Button className="h-7 px-2.5" onClick={() => onApprove(requestId, "deny")}>
            Deny
          </Button>
          <Button variant="primary" className="h-7 px-2.5" onClick={() => onApprove(requestId, "allow")}>
            Allow
          </Button>
        </span>
      </div>
      <Suspense fallback={null}>
        <ApprovalBody name={name} input={input} title={block.text} />
      </Suspense>
      {/* A quiet link under what it would allow: a rule for every call after this one is not the default answer. */}
      {always && (
        <button
          type="button"
          onClick={() => onApprove(requestId, "always")}
          className="-mt-1 self-start text-[12px] text-text-muted transition-colors hover:text-text"
        >
          Always allow
        </button>
      )}
    </div>
  );
});
