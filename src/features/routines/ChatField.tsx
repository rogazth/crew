import { useShallow } from "zustand/shallow";
import { FormButtons } from "../../kit/Form";
import { Icon } from "../../kit/Icon";
import { Mark } from "../../kit/Mark";
import { Select, type Option } from "../../kit/Select";
import { BotFace } from "../../state/BotFace";
import { NEW_EACH } from "../../state/newRoutines";
import { useSessions } from "../../state/sessions";

type ChatFieldProps = {
  workspaceId: string;
  value: string;
  /** Those it can be. A bot's routine is on its machine, and stays among bots; the others are not anywhere yet. */
  among: { bots: readonly string[]; sessions: boolean };
  locked: boolean;
  onChange: (chat: string) => void;
};

/** Where a routine does its work: another session each time, a session that goes on, or a bot. */
export function ChatField({ workspaceId, value, among, locked, onChange }: ChatFieldProps) {
  const listed = useSessions((state) => state.lists[workspaceId]?.sessions) ?? [];
  const { bots } = among;
  // Opened from a chat that is on no list, as a subagent's.
  const other = value !== NEW_EACH && !bots.includes(value) && !listed.includes(value);
  const known = useSessions((state) => other && state.rows[value] !== undefined);
  const sessions = among.sessions ? [...listed, ...(known ? [value] : [])] : [];
  const names = useSessions(useShallow((state) => [...bots, ...sessions].map((id) => state.rows[id]?.name ?? "")));
  const providers = useSessions(useShallow((state) => sessions.map((id) => state.rows[id]?.provider ?? "")));
  const options: Option<string>[] = [
    ...(among.sessions ? [{ value: NEW_EACH, label: "New session each time", picture: <Icon name="new-session" size={15} /> }] : []),
    ...bots.map((id, at) => ({ value: id, label: names[at]!, picture: <BotFace sessionId={id} size={18} />, ...(at === 0 && among.sessions && { head: "Bots" }) })),
    ...sessions.map((id, at) => ({ value: id, label: names[bots.length + at]!, picture: <Mark provider={providers[at]!} />, ...(at === 0 && { head: "Sessions" }) })),
  ];
  return (
    <FormButtons name="Chat">
      <Select label="Chat" className="flex-1" hint="Choose another" options={options} value={value} disabled={locked || options.length === 0} onChange={onChange} />
    </FormButtons>
  );
}
