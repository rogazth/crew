import { useMachineSetup } from "../../hooks/useStartMachine";
import { EnvGlyph } from "../../chrome/EnvBits";
import { LOCAL } from "../../lib/client/route";
import { midSentence } from "../../lib/startMachine";
import { RAISED } from "../settings/ui";
import { ActionWord } from "./ComposerParts";
import { busyMark } from "./StartNotice";

/**
 * Where the composer goes while the workspace isn't on the machine: nothing starts there until a person puts it on it.
 * `chat`: under a chat of when it was, which stays to read.
 */
export function NotHereRow({ workspaceId, envId, name, chat = false }: { workspaceId: string; envId: string; name: string; chat?: boolean }) {
  const setup = useMachineSetup(workspaceId);
  const busy = setup.busy === envId;
  const failed = setup.failed?.envId === envId ? setup.failed.error : null;
  const where = midSentence(name);
  const text = busy
    ? `Setting up on ${where}…`
    : failed === "update"
      ? `Update Crew on ${where} to set it up there.`
      : failed
        ? `This workspace couldn’t be set up on ${where}.`
        : `This workspace ${chat ? "is no longer" : "isn’t"} on ${where}.`;
  return (
    <div className="mx-auto w-full max-w-chat shrink-0 px-6 pb-2">
      <div
        data-not-here
        role="status"
        title={failed && failed !== "update" ? failed : chat ? "You can read this chat, and go on with it once the workspace is on this machine again." : text}
        className={`flex h-10 min-w-0 items-center gap-2.5 rounded-xl pr-1.5 pl-2.5 text-[12.5px] whitespace-nowrap ${RAISED}`}
      >
        {busy ? busyMark : <EnvGlyph remote={envId !== LOCAL} className="size-4" />}
        <span className="min-w-0 truncate font-medium text-text">{text}</span>
        <span className="flex-1" />
        {!busy && failed !== "update" && <ActionWord onClick={() => setup.run(envId)}>{failed ? "Try again" : "Set up"}</ActionWord>}
      </div>
    </div>
  );
}
