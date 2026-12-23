import { ArrowRightIcon, BrainIcon, CheckIcon, FileTextIcon, FolderIcon, ImageIcon, XIcon } from "lucide-react";
import { memo, useState, useSyncExternalStore } from "react";
import { Button } from "../../chrome/kit";
import { FaceTile, WorkspaceTile } from "../../chrome/WorkspaceTile";
import { useImage } from "../../hooks/useImage";
import type { Block } from "../../lib/blocks";
import { confirmCopy, iconLine, settledLine } from "../../lib/confirmCopy";
import { subscribePlaces, workspacesKnown } from "../../lib/placeStore";
import type { BlockConfirm, ConfirmKind } from "../../lib/protocol";
import { answerCard } from "../../lib/sharedWorkspaces";
import { StepLine } from "./StepLine";
import { useChatEnv, useChatSession } from "./context";

const ICONS: Record<ConfirmKind, typeof BrainIcon> = {
  description: FileTextIcon,
  memory: BrainIcon,
  workspaceDescription: FolderIcon,
  workspaceRules: FolderIcon,
  workspaceIcon: ImageIcon,
};

/** How long an answered card waits to settle: one of another machine hears back from Central first. */
const SETTLES = 5_000;

/**
 * A change the agent asked for and waits on the user to confirm, drawn as an
 * approval is: the answer beside the question, the text it proposes under it.
 * Once answered it is one quiet line that says what came of it. The copy is
 * drawn from the card's fields, not from the block's text (which a model
 * reads and speaks of "the user").
 */
export const ConfirmCard = memo(function ConfirmCard({ block, marked }: { block: Block; marked: string | null }) {
  const confirm = block.confirm;
  const session = useChatSession();
  const { src: image } = useImage(confirm?.image ?? "", useChatEnv());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!confirm) return null;
  const found = marked === block.id ? " crew-found" : "";
  const Icon = ICONS[confirm.kind];

  if (confirm.state !== "pending") {
    const failed = confirm.state === "stale";
    return (
      <div className={`crew-settled${found}`} data-block={block.id} data-confirm={confirm.state}>
        <StepLine icon={confirm.state === "applied" ? CheckIcon : confirm.state === "declined" ? XIcon : Icon} failed={failed} id={block.id}>
          <span className="truncate">{settledLine(confirm)}</span>
        </StepLine>
      </div>
    );
  }

  const copy = confirmCopy(confirm);
  // The image is being read, or cannot be: nobody says yes to one they have not seen.
  const unread = confirm.image !== undefined && image === null;
  const answer = (apply: boolean) => {
    if (!session || busy) return;
    setBusy(true);
    setError(null);
    answerCard(session.id, confirm, apply).then(
      // The card settles when its machine says so, a moment later; if it never does, it can be answered again.
      () => window.setTimeout(() => setBusy(false), SETTLES),
      (failure) => {
        setError(failure instanceof Error ? failure.message : String(failure));
        setBusy(false);
      },
    );
  };
  return (
    <div role="group" aria-label={copy.title} className={`crew-card my-2${found}`} data-approval-card data-block={block.id} data-confirm="pending">
      <div className="flex items-center gap-2.5">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-warning/15 text-warning">
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">{copy.title}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          <Button className="h-7 px-2.5" disabled={busy} onClick={() => answer(false)}>
            {copy.keep}
          </Button>
          <Button variant="primary" className="h-7 px-2.5" disabled={busy || unread} onClick={() => answer(true)}>
            {copy.make}
          </Button>
        </span>
      </div>
      {confirm.kind === "workspaceIcon" ? <IconChange confirm={confirm} image={image} unread={unread} workspaceId={session?.workspaceId} /> : <TextChange confirm={confirm} />}
      {error && (
        <p role="alert" className="text-[12px] leading-4 text-danger">
          {error}
        </p>
      )}
    </div>
  );
});

function TextChange({ confirm }: { confirm: BlockConfirm }) {
  return (
    <>
      {/* What it replaces, struck through: for a removal, the entry going away. */}
      {confirm.before ? (
        <p className="whitespace-pre-wrap text-[13px] leading-[19px] text-text-muted line-through decoration-text-muted/50">{confirm.before}</p>
      ) : null}
      {confirm.action !== "remove" && confirm.body ? <p className="whitespace-pre-wrap text-[13px] leading-[19px]">{confirm.body}</p> : null}
    </>
  );
}

/** Under each icon, the window's own ground: one that is transparent or very wide would float on the card. */
const GROUND = "block shrink-0 rounded-[15px] bg-canvas";

/** The icon the workspace has now and the one proposed, both as the rail draws them. */
function IconChange({
  confirm,
  image,
  unread,
  workspaceId,
}: {
  confirm: BlockConfirm;
  image: string | null;
  /** Its image is not here: initials in its place would propose something else. */
  unread: boolean;
  workspaceId: string | undefined;
}) {
  const workspace = useSyncExternalStore(subscribePlaces, () => workspacesKnown()?.find((one) => one.id === workspaceId));
  const line = iconLine(confirm);
  return (
    <div className="flex items-center gap-3">
      {workspace ? (
        <>
          <span role="img" aria-label="Icon now" className={GROUND}>
            <WorkspaceTile workspace={workspace} size="lg" />
          </span>
          <ArrowRightIcon aria-hidden className="size-4 shrink-0 text-icon" />
        </>
      ) : null}
      <span role="img" aria-label="Proposed icon" className={GROUND}>
        {unread ? <span className="block size-12 rounded-[15px] bg-fill" /> : <FaceTile name={workspace?.name ?? ""} image={image} fill={confirm.action === "upload"} size="lg" />}
      </span>
      <span className="min-w-0 flex-1 text-[13px] leading-[19px] break-words text-text-muted">{line}</span>
    </div>
  );
}
