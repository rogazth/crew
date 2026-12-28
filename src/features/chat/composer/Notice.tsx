import { Button } from "../../../kit/Button";
import { Icon } from "../../../kit/Icon";
import { IconButton } from "../../../kit/IconButton";
import { envOfSession } from "../../../lib/client/registry";
import { isGone, modelLabel, providerName } from "../../../lib/models";
import { dayName, timeOfDay } from "../../../lib/time";
import { useChatMachine } from "../../../state/chatMachine";
import { reloadAgent, resumeChat, sayProblem, useComposing } from "../../../state/composer";
import { agentProblem, agentsOn, useAgents, useChoice } from "../../../state/models";
import { tryAgain, useNotMade } from "../../../state/newSessions";
import { useSessions } from "../../../state/sessions";

const at = (time: number) => (dayName(time) === "Today" ? timeOfDay(time) : `${timeOfDay(time)} on ${new Date(time).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`);

/** Why the chat can't go on as it is, in a line over the field, with what can be done about it. What was written stays. */
export function Notice({ sessionId, fresh, onModels }: { sessionId: string; fresh: boolean; onModels: () => void }) {
  const env = envOfSession(sessionId);
  const { provider, model } = useChoice(sessionId);
  const problem = useComposing((state) => state.problems[sessionId]);
  const busy = useComposing((state) => sessionId in state.busy);
  const paused = useSessions((state) => state.rows[sessionId]?.paused === true);
  const limit = useSessions((state) => state.rows[sessionId]?.limitUntil ?? null);
  const unable = useAgents((state) => agentProblem(state, env, provider));
  const listed = useAgents((state) => agentsOn(state, env).listed);
  const off = useChatMachine(sessionId);
  const notMade = useNotMade((state) => state[sessionId]);
  const who = providerName(provider);

  if (problem)
    return (
      <Line bad text={problem}>
        {busy && (
          <Button small look="quiet" onClick={() => void reloadAgent(sessionId, true)}>
            Reload anyway
          </Button>
        )}
        <IconButton icon="x" label="Dismiss" onClick={() => sayProblem(sessionId, null)} />
      </Line>
    );
  if (notMade || (fresh && off))
    return (
      <Line bad text={off ?? notMade!}>
        <Button small look="quiet" onClick={() => tryAgain(sessionId)}>
          Try again
        </Button>
      </Line>
    );
  // The chat says it.
  if (off) return null;
  if (unable) return <Line text={unable} />;
  if (limit !== null) return <Line text={`${who} reached its limit. This chat goes on by itself at ${at(limit)}`} />;
  if (paused)
    return (
      <Line text="Paused after 20 turns on its own">
        <Button small look="quiet" onClick={() => void resumeChat(sessionId)}>
          Resume
        </Button>
      </Line>
    );
  if (isGone(provider, model, listed))
    return (
      <Line text={`${modelLabel(provider, model, listed)} is no longer available`}>
        <Button small look="quiet" onClick={onModels}>
          Choose another
        </Button>
      </Line>
    );
  return null;
}

function Line({ text, bad = false, children }: { text: string; bad?: boolean; children?: React.ReactNode }) {
  return (
    <div role={bad ? "alert" : "status"} className="write-notice">
      <Icon name="alert" size={15} className={bad ? "text-bad" : "text-t3"} />
      <span title={text} className="min-w-0 truncate">
        {text}
      </span>
      {children}
    </div>
  );
}
