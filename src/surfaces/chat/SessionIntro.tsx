// A new session's first screen and Home, as one
// family: who it is above the composer, ways in below it.
import { GitBranchIcon, type LucideIcon as Icon } from "lucide-react";
import type { ReactNode } from "react";
import { BotAvatar } from "../../chrome/BotAvatar";
import { CrewGlyph } from "../../chrome/CrewGlyph";
import { machineIcon } from "../../chrome/EnvBits";
import { useEnvStates, useSessionLink } from "../../hooks/useEnvLinks";
import { LOCAL } from "../../lib/client/route";
import { isOff } from "../../lib/envText";
import type { Session } from "../../lib/types";
import { usePanePlace, WorktreeFact } from "./panePlace";
import { branchOf, useWhere } from "./where";
import { PAGE_TITLE } from "../../chrome/kit";

/** A fact about where or how something runs: a filled pill, never an outline. */
export function Fact({ icon: Glyph, children, title, tone }: { icon: Icon; children: ReactNode; title?: string | undefined; tone?: "warning" }) {
  return (
    <span className="ds-fact" title={title} {...(tone ? { "data-tone": tone } : {})}>
      <Glyph />
      <span>{children}</span>
    </span>
  );
}

/** A way in: a glyph, what it does, and one line on how. A click drafts it; nothing is sent. */
export function StarterCard({ icon: Glyph, title, hint, onClick }: { icon: Icon; title: string; hint: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="ds-starter">
      <Glyph />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-[13px] font-medium text-text">{title}</span>
        <span className="text-[12px] leading-4 text-text-muted">{hint}</span>
      </span>
    </button>
  );
}

/**
 * The first screen's head, one skeleton for Home and every session: a mark, a
 * title, a line, and the facts about where it runs.
 */
export function EmptyHead({
  mark,
  title,
  line,
  facts,
}: {
  mark: ReactNode;
  title: string;
  line?: string | undefined;
  facts?: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-chat flex-col items-center gap-4 px-6 pb-5 text-center">
      {mark}
      <div className="flex flex-col items-center gap-1">
        <h1 className={PAGE_TITLE}>{title}</h1>
        {line && <p className="max-w-lg text-[13px] leading-5 text-balance text-text-muted">{line}</p>}
      </div>
      {facts && <div className="flex flex-wrap justify-center gap-1.5">{facts}</div>}
    </div>
  );
}

/** The machine a session runs on, fixed once it starts, and how it stands; with only this Mac there is nothing to say. */
function MachineStarted({ sessionId, name, remote }: { sessionId: string; name: string; remote: boolean }) {
  const several = useEnvStates().some((link) => link.id !== LOCAL);
  const link = useSessionLink(sessionId);
  if (!remote && !several) return null;
  const off = link && isOff(link);
  return (
    <Fact icon={machineIcon(remote)} title={`This session runs on ${name}`} {...(off ? { tone: "warning" as const } : {})}>
      {off ? (link.mismatch ? `Update Crew on ${name}` : `${name} is off`) : name}
    </Fact>
  );
}

/** A session's head: a bot is its face and name, any other session is the app's own question about its folder. */
export function IntroHead({ session }: { session: Session }) {
  const where = useWhere(session);
  const pane = usePanePlace(session.id);
  const branch = branchOf(where);
  const bot = session.kind === "bot";
  return (
    <EmptyHead
      mark={
        bot ? (
          <BotAvatar seed={session.id} bare animated={session.status === "working"} className="size-14" />
        ) : (
          <CrewGlyph className="size-14" />
        )
      }
      title={bot ? session.name || "New session" : "What are we working on?"}
      facts={
        <>
          {/* A bot lives outside any worktree: only a plain session can start in one. */}
          {!bot &&
            (pane ? (
              <WorktreeFact place={pane.place} places={pane.places} onMove={pane.onMove} onCreate={pane.onCreate} blocked={pane.blocked} />
            ) : (
              branch && <Fact icon={GitBranchIcon}>{branch}</Fact>
            ))}
          <MachineStarted sessionId={session.id} name={where.machine} remote={where.remote} />
        </>
      }
    />
  );
}

/** Under the composer, on a first screen that has ways in (Home's): a row of them. */
export function IntroWaysFrame({ children }: { children?: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-chat flex-col gap-6 px-6 pt-2 pb-8">
      {children ? <div className="grid grid-cols-3 gap-2 px-1">{children}</div> : null}
    </div>
  );
}
