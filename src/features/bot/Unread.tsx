import { Button } from "../../kit/Button";
import { readBotAgain } from "../../state/botReader";

/** What its machine could not say. */
export function Unread({ sessionId, said }: { sessionId: string; said: string }) {
  return (
    <div role="status" className="flex items-center gap-3 text-t2">
      {said}
      <Button small onClick={() => readBotAgain(sessionId)}>
        Try again
      </Button>
    </div>
  );
}
