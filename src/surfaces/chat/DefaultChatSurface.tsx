import { useMemo, useRef, useState } from "react";
import { awaitsUser, choicePicks, openChoices, showsNothing } from "../../lib/blocks";
import { isRetiredProvider } from "../../lib/providers";
import { ChatFind } from "./ChatFind";
import { ChatSessionContext, ChoiceContext, QueueContext, type ChoiceScope } from "./context";
import { Composer } from "./Composer";
import { PausedRow, WakesRow, wakesBySelf } from "./ComposerParts";
import { NotHereRow } from "./NotHereRow";
import { OffRow } from "./OffRow";
import { RetiredRow } from "./RetiredRow";
import { IntroHead } from "./SessionIntro";
import { Transcript } from "./Transcript";
import type { ChatSurfaceProps } from "./surface";

export function DefaultChatSurface({
  session,
  blocks,
  working,
  active,
  more,
  loadingEarlier,
  onLoadEarlier,
  focusId,
  ready,
  draft,
  files,
  picked,
  onPickPath,
  over,
  field,
  onDraft,
  onSend,
  sent = 0,
  onStop,
  whileWorking,
  queue,
  work,
  onAttach,
  onPasteFiles,
  onRemoveFile,
  uploads,
  onDismissUpload,
  onApprove,
  onAnswer,
  onPick,
  loading = false,
  off = null,
  takenOff = null,
  onOptions,
  switchProvider = false,
  overlay,
  inThread = false,
  agents,
  readOnly = false,
  finding = null,
  onCloseFind,
  waitingCards,
}: ChatSurfaceProps) {
  const surface = useRef<HTMLDivElement>(null);
  // The row the find left the reader on keeps its mark, but closing the bar
  // must not light it as if a hit had just sent them there.
  const [left, setLeft] = useState<string | null>(null);
  const [wasFinding, setWasFinding] = useState(finding !== null);
  if ((finding !== null) !== wasFinding) {
    setWasFinding(finding !== null);
    if (finding === null) setLeft(focusId);
  }
  // A retired provider's session reads in full and takes nothing new.
  const retired = isRetiredProvider(session.provider);
  // Nothing drawn and nothing on its way: the first screen. A new bot greeting is at work with its chat still bare.
  const empty = !working && showsNothing(blocks, session.kind === "bot");
  const quiet = finding !== null || (focusId !== null && focusId === left);
  const chatSession = useMemo(
    () => ({ id: session.id, provider: session.provider, workspaceId: session.workspaceId, ...(session.kind === "bot" ? { bot: true } : {}), ...(session.kind !== "child" ? { quiet: true } : {}) }),
    [session.id, session.provider, session.workspaceId, session.kind],
  );
  // A bot's chat draws its offers; one read only keeps those answered and offers nothing new.
  const draws = session.kind === "bot" && !inThread;
  const offers = draws && !readOnly && !retired && !off && !takenOff ? onPick : undefined;
  const choices = useMemo<ChoiceScope | null>(() => {
    if (!draws) return null;
    const picks = choicePicks(blocks);
    if (!offers) return { open: new Set(), hot: null, picks };
    const open = openChoices(blocks);
    // Only the tab on screen answers the keyboard.
    return { open: new Set(open), hot: active ? (open[0] ?? null) : null, pick: offers, picks };
  }, [active, blocks, draws, offers]);
  return (
    <ChatSessionContext value={chatSession}>
      <ChoiceContext value={choices}>
      <QueueContext value={queue ?? null}>
      <div ref={surface} data-quiet-found={quiet || undefined} className="relative flex min-h-0 flex-1 flex-col">
        {over && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-canvas/70">
            <span className="crew-ink rounded-full px-3 py-1 text-[12px] font-medium">
              Drop files to attach
            </span>
          </div>
        )}
        {empty ? (
          <div className="flex min-h-0 flex-[4] flex-col items-center justify-end overflow-hidden">
            {!loading && <IntroHead session={session} />}
          </div>
        ) : (
          <Transcript
            blocks={blocks}
            working={working}
            active={active}
            more={more}
            loadingEarlier={loadingEarlier}
            onLoadEarlier={onLoadEarlier}
            focusId={focusId}
            waitingCards={waitingCards}
            placeFocus={finding === null}
            onApprove={onApprove}
            onAnswer={onAnswer}
            sent={sent}
            foot={retired || off || takenOff ? null : session.paused ? <PausedRow sessionId={session.id} /> : !working && wakesBySelf(session) ? <WakesRow session={session} /> : null}
          />
        )}
        {retired ? (
          !readOnly && <RetiredRow session={session} />
        ) : off ? (
          !readOnly && <OffRow link={off} />
        ) : takenOff ? (
          !readOnly && <NotHereRow workspaceId={session.workspaceId} {...takenOff} chat />
        ) : !readOnly && (
          <Composer
            escBack={inThread}
            centered={empty}
            ref={field}
            session={session}
            draft={draft}
            files={files}
            {...(picked ? { picked } : {})}
            {...(onPickPath ? { onPickPath } : {})}
            working={working}
            ready={ready}
            waiting={blocks.some(awaitsUser)}
            onDraft={onDraft}
            onAttach={onAttach}
            onPasteFiles={onPasteFiles}
            onRemoveFile={onRemoveFile}
            uploads={uploads}
            onDismissUpload={onDismissUpload}
            onSend={onSend}
            onStop={onStop}
            {...(whileWorking ? { whileWorking } : {})}
            {...(work ? { work } : {})}
            {...(agents ? { agentsLine: agents } : {})}
            {...(onOptions ? { onOptions } : {})}
            switchProvider={switchProvider}
          />
        )}
        {/* The band the new tab's ways in take (Home's), empty here: the composer sits where it does there. */}
        {empty && <div className="min-h-0 flex-[6]" />}
        {finding !== null && onCloseFind && blocks.length > 0 && (
          <ChatFind
            sessionId={session.id}
            active={active}
            token={finding}
            root={surface}
            revision={blocks.length}
            onClose={onCloseFind}
          />
        )}
        {overlay}
      </div>
      </QueueContext>
      </ChoiceContext>
    </ChatSessionContext>
  );
}
