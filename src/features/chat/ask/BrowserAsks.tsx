import { useEffect, useState } from "react";
import { Button } from "../../../kit/Button";
import { Checkbox } from "../../../kit/Checkbox";
import { LEAVE_LASTS } from "../../../lib/browser/bridge";
import { seenInLine } from "../../../lib/seen";
import { BotFace } from "../../../state/BotFace";
import { revokeAccess, useAccess, type AccessAnswer, type AccessAsk, type AccessEnd } from "../../../state/browserAccess";
import { answerAccess } from "../../../state/browserAccessLive";
import { LOCAL } from "../../../lib/client/registry";
import { machineName } from "../../../state/machines";
import { useSessions } from "../../../state/sessions";
import { toWriter } from "../toWriter";
import { Answered } from "./Answered";
import { AskBody } from "./AskBody";
import { AskCard } from "./AskCard";
import "./ask.css";

/** At the end of a chat: whoever in it waits to use the person's browser, their tabs and what they are signed in to. Several can at once. */
export default function BrowserAsks({ sessionId }: { sessionId: string }) {
  const asks = useAccess((state) => state.asks);
  const bot = useSessions((state) => state.rows[sessionId]?.kind === "bot");
  return asks
    .filter(({ chats }) => chats.includes(sessionId))
    .map((ask, at) => (
      <div key={ask.id} className="talk-row" data-by="agent" data-gap={at === 0 ? "near" : "close"}>
        <div className="ask">
          <Ask ask={ask} place={at} />
        </div>
        {bot && at === 0 && (
          <span className="talk-face">
            <BotFace sessionId={sessionId} size={22} />
          </span>
        )}
      </div>
    ));
}

/** A press meant for what was there before the card, or for the card above it that has just gone, is no answer. */
const EARLY_MS = 500;
function useEarly(place: number): boolean {
  const [ready, setReady] = useState<number | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setReady(place), EARLY_MS);
    return () => clearTimeout(timer);
  }, [place]);
  return ready !== place;
}

/** What it was asked for: a site, whose pages it uses as the person, or to act on the page they are on. */
function Ask({ ask, place }: { ask: AccessAsk; place: number }) {
  const { id, sessionId, sessionName, envId, url, title, why, near, signsIn } = ask;
  const problem = useAccess((state) => state.problems[id]);
  const helps = useSessions((state) => state.rows[state.rows[sessionId]?.parentId ?? ""]?.name);
  const early = useEarly(place);
  const [any, setAny] = useState(false);
  const answer = (said: AccessAnswer) => () => {
    if (early) return;
    void answerAccess(ask, said);
    toWriter();
  };
  const site = seenInLine(ask.site);
  // All of it: the site alone does not say what is opened there.
  const more = !/^https?:\/\/[^/]*\/?$/i.test(url);
  const facts = [
    ...(helps ? [{ name: "Started by", value: helps }] : []),
    ...(envId !== LOCAL ? [{ name: "Runs on", value: machineName(envId) }] : []),
    ...(near ? [{ name: "Reaches", value: "This machine or your network" }] : []),
    ...(signsIn ? [{ name: "Signs you in", value: "As the agent is there" }] : []),
    { name: "Lasts", value: why === "used" ? "Until you use the page again" : LEAVE_LASTS },
    ...(title.trim() ? [{ name: "Page", value: title.trim() }] : []),
    ...(more ? [{ name: "Address", value: url }] : []),
  ];
  return (
    <AskCard
      icon="web"
      title={`${seenInLine(sessionName)} wants to use ${why === "used" ? "the page you are on" : "your browser"}`}
      line={why === "used" ? site : `On ${site}, as you`}
      problem={problem}
      early={early}
      aside={
        why === "site" &&
        !near && (
          <Checkbox on={any} onChange={setAny}>
            Any site
          </Checkbox>
        )
      }
      no={{ word: "Deny", act: answer("deny") }}
      yes={{ word: "Allow", act: answer(any ? "any" : "allow") }}
    >
      <AskBody kind="web" prose={false} body={[]} facts={facts} />
    </AskCard>
  );
}

const SAID = { allow: "Allowed", any: "Allowed, any site", deny: "Denied", gone: "No longer asked" };

/** Those that ended while a row was the last of the chat, under it. */
export function BrowserEnds({ sessionId, row }: { sessionId: string; row: string }) {
  const ends = useAccess((state) => state.ends[sessionId]);
  return ends?.filter(({ after }) => after[sessionId] === row).map((end) => <Ended key={end.ask.id} sessionId={sessionId} end={end} />);
}

/** While its leave lasts, it opens onto the way to take it back. */
function Ended({ sessionId, end: { ask, said, at } }: { sessionId: string; end: AccessEnd }) {
  const yes = said === "allow" || said === "any";
  const lasts = useAccess(({ leaves }) => {
    const leave = leaves[ask.sessionId];
    return yes && leave !== undefined && (leave.any || leave.sites.includes(ask.site));
  });
  return (
    <div className="ask mt-2">
      <Answered sessionId={sessionId} line={ask.id} end={{ what: `${seenInLine(ask.sessionName)} wanted to use ${seenInLine(ask.site)}`, said: SAID[said], ok: yes, at }}>
        {lasts && (
          <Button small onClick={() => revokeAccess(ask.envId, ask.sessionId)}>
            Stop allowing it
          </Button>
        )}
      </Answered>
    </div>
  );
}
