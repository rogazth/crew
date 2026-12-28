import { useEffect, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../../kit/Button";
import { Checkbox } from "../../kit/Checkbox";
import { Field } from "../../kit/Field";
import { Form, FormField } from "../../kit/Form";
import { Icon, type IconName } from "../../kit/Icon";
import { IconButton } from "../../kit/IconButton";
import type { PagePrompt, PromptAnswer } from "../../lib/browser/bridge";
import { PERMISSION_LABELS } from "../../lib/browser/permissions";
import { siteName } from "../../lib/browser/url";
import { controlsOf } from "../../state/browserControls";
import { answerPrompt } from "../../state/browserEvents";
import { useLoaded } from "../../state/browserLoaded";
import { machineOfAlias } from "../../state/browserMachines";
import { liveOf, useLive, usePages } from "../../state/browserPages";
import { decideSite } from "../../state/browserSites";
import { PERMISSION_ICON } from "./permissionIcons";

type Of<Kind extends PagePrompt["kind"]> = Extract<PagePrompt, { kind: Kind }>;
type Asked<Kind extends PagePrompt["kind"]> = { prompt: Of<Kind>; /** It takes no answer yet. */ early?: boolean | undefined; onAnswer: (answer: PromptAnswer) => void };

/** What a page waits on the person for, one at a time, in its corner. */
export function PagePrompts({ id }: { id: string }) {
  const prompt = useLive((state) => liveOf(state, id).prompts[0]);
  const secret = usePages((pages) => pages[id]?.private === true);
  const shown = useLoaded(({ places }) => places[id]?.shown);
  if (!prompt) return null;
  const answer = (given: PromptAnswer) => {
    answerPrompt(prompt.id, given);
    // Main remembers it too, and a private page's only there, until it is closed.
    if (prompt.kind === "permission" && given && "remember" in given && given.remember && !secret) void decideSite(prompt.origin, prompt.permissions, given.allow ? "allow" : "block");
    if (TAKES_KEYS.has(prompt.kind)) setTimeout(() => giveKeys(id), NEXT_MS);
  };
  if (LETS.has(prompt.kind)) return <Settling key={`${prompt.id} ${shown}`} prompt={prompt} onAnswer={answer} />;
  return <Prompt key={prompt.id} prompt={prompt} onAnswer={answer} />;
}

/** What gives a page something outside itself. */
const LETS = new Set<PagePrompt["kind"]>(["permission", "external", "system"]);
/** The press that answered the last card, or that the page asked for, may land on one that has just come: it was not for this one. */
const SETTLE_MS = 500;

function Settling(asked: { prompt: PagePrompt; onAnswer: (answer: PromptAnswer) => void }) {
  const [early, setEarly] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setEarly(false), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);
  return <Prompt prompt={asked.prompt} early={early} onAnswer={(answer) => early || asked.onAnswer(answer)} />;
}

/** The page is stopped until these are answered, so the keys are theirs. */
const TAKES_KEYS = new Set<PagePrompt["kind"]>(["dialog", "leave", "auth"]);

/** A page often asks again at once. Given the keys in between, it would keep them, stopped as it is. */
const NEXT_MS = 120;
function giveKeys(id: string) {
  if (document.activeElement === document.body && liveOf(useLive.getState(), id).prompts.length === 0) controlsOf(id)?.focus();
}

function Prompt({ prompt, early, onAnswer }: Asked<PagePrompt["kind"]>) {
  switch (prompt.kind) {
    case "permission":
      return <Permission prompt={prompt} early={early} onAnswer={onAnswer} />;
    case "auth":
      return <SignIn prompt={prompt} onAnswer={onAnswer} />;
    case "external":
      return (
        <Card aloud icon="external" title={`Open ${prompt.app}?`} said={prompt.origin && `${siteName(prompt.origin)} asks for it`} onNo={() => onAnswer({ open: false })}>
          <Answers no="Cancel" yes="Open" early={early} onNo={() => onAnswer({ open: false })} onYes={() => onAnswer({ open: true })} />
        </Card>
      );
    case "system": {
      const what = prompt.permissions.map((kind) => PERMISSION_LABELS[kind].name.toLowerCase()).join(" and ");
      return (
        <Card aloud icon="alert" title={`This Mac is blocking the ${what}`} onNo={() => onAnswer({ settings: false })}>
          <Answers no="Not now" yes="Open System Settings" early={early} onNo={() => onAnswer({ settings: false })} onYes={() => onAnswer({ settings: true })} />
        </Card>
      );
    }
    case "notice":
      return <Card aloud icon="alert" title={prompt.text} onNo={() => onAnswer(null)} />;
    case "leave":
      return (
        <Card icon="alert" title="Leave this page?" said="What you changed may not be saved" onNo={() => onAnswer({ leave: false })}>
          <Answers no="Stay" yes="Leave" first onNo={() => onAnswer({ leave: false })} onYes={() => onAnswer({ leave: true })} />
        </Card>
      );
    case "dialog":
      return <Dialog prompt={prompt} onAnswer={onAnswer} />;
  }
}

type CardProps = { icon: IconName; title: string; /** It does not take the keys, so it is said as it comes: one meant for the page could give an answer here. */ aloud?: boolean; said?: string | false; /** What Escape says, and the way out of one with nothing to answer. */ onNo: () => void; children?: ReactNode };

function Card({ icon, title, aloud = false, said, onNo, children }: CardProps) {
  const press = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    onNo();
  };
  return (
    <div
      role="dialog"
      aria-label={title}
      onKeyDown={press}
      className="absolute top-2.5 left-2.5 z-2 flex max-h-[calc(100%-20px)] w-90 max-w-[calc(100%-20px)] flex-col gap-3.5 overflow-y-auto rounded-r3 bg-pop p-4 text-t2 shadow-float [--card:var(--raised)] transition-[opacity,translate] duration-200 ease-out starting:-translate-y-1 starting:opacity-0"
    >
      {/* As what an agent asks in a chat (chat/ask/AskCard.tsx): who asks is another, the question is the same. */}
      <header className="flex items-start gap-3">
        <span className="grid size-8 flex-none place-items-center rounded-r2 bg-card text-t1 shadow-lift">
          <Icon name={icon} size={16} />
        </span>
        <span className="flex min-h-8 min-w-0 flex-1 flex-col justify-center">
          <strong role={aloud ? "alert" : undefined} className="text-head font-medium text-pretty wrap-anywhere text-t1">{title}</strong>
          {said && <span className="wrap-anywhere text-t3">{said}</span>}
        </span>
        {!children && <IconButton icon="x" label="Close" className="mt-0.5 -mr-1" onClick={onNo} />}
      </header>
      {children}
    </div>
  );
}

/** `first`: the keys start on No. */
function Answers({ no, yes, first = false, early, onNo, onYes }: { no: string | null; yes: string; first?: boolean; early?: boolean | undefined; onNo: () => void; onYes?: () => void }) {
  return (
    <footer role="group" aria-disabled={early} className="flex justify-end gap-2">
      {no && (
        <Button look="quiet" autoFocus={first} onClick={onNo}>
          {no}
        </Button>
      )}
      <Button look="main" type={onYes ? "button" : "submit"} onClick={onYes}>
        {yes}
      </Button>
    </footer>
  );
}

function Permission({ prompt: { origin, permissions, machine }, early, onAnswer }: Asked<"permission">) {
  const [only] = permissions;
  const does = machine ? [`reach apps running on ${machineOfAlias(machine)}`] : permissions.map((kind) => PERMISSION_LABELS[kind].does.toLowerCase());
  const [first, ...more] = does;
  return (
    <Card aloud icon={PERMISSION_ICON[only!]} title={`${siteName(origin)} wants to ${[first, ...more.map((does) => does.replace(/^use your /, ""))].join(" and ")}`} onNo={() => onAnswer({ allow: false, remember: false })}>
      <Answers no="Block" yes="Allow" early={early} onNo={() => onAnswer({ allow: false, remember: true })} onYes={() => onAnswer({ allow: true, remember: true })} />
    </Card>
  );
}

function SignIn({ prompt: { origin, realm, secure }, onAnswer }: Asked<"auth">) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const send = (event: FormEvent) => {
    event.preventDefault();
    onAnswer({ username, password });
  };
  return (
    <Card icon="lock" title={`Sign in to ${siteName(origin)}`} said={secure ? realm : "What you write here can be read on the way"} onNo={() => onAnswer(null)}>
      <form onSubmit={send} className="flex flex-col gap-3.5">
        <Form>
          <FormField name="Username">
            <Field autoFocus value={username} autoComplete="username" onChange={({ target }) => setUsername(target.value)} />
          </FormField>
          <FormField name="Password">
            <Field type="password" value={password} autoComplete="current-password" onChange={({ target }) => setPassword(target.value)} />
          </FormField>
        </Form>
        <Answers no="Cancel" yes="Sign in" onNo={() => onAnswer(null)} />
      </form>
    </Card>
  );
}

/** `alert`, `confirm` and `prompt`: the site's own words, said as its own. */
function Dialog({ prompt: { type, origin, text, value: given, again }, onAnswer }: Asked<"dialog">) {
  const [value, setValue] = useState(given);
  const [quiet, setQuiet] = useState(false);
  const no = () => onAnswer({ ok: false, value: "", quiet });
  const send = (event: FormEvent) => {
    event.preventDefault();
    onAnswer({ ok: true, value, quiet });
  };
  return (
    <Card icon="message" title={origin ? `${siteName(origin)} says` : "This page says"} onNo={no}>
      <form onSubmit={send} className="flex min-h-0 flex-col gap-3.5">
        {text && <p className="max-h-60 overflow-y-auto leading-5 whitespace-pre-wrap wrap-anywhere text-t1 select-text">{text}</p>}
        {type === "prompt" && <Field autoFocus value={value} aria-label={text || "Answer"} onFocus={({ target }) => target.select()} onChange={({ target }) => setValue(target.value)} />}
        {again && (
          <Checkbox on={quiet} onChange={setQuiet}>
            Keep this page from asking again
          </Checkbox>
        )}
        <footer className="flex justify-end gap-2">
          {type !== "alert" && (
            <Button look="quiet" onClick={no}>
              Cancel
            </Button>
          )}
          <Button look="main" type="submit" autoFocus={type !== "prompt"}>
            OK
          </Button>
        </footer>
      </form>
    </Card>
  );
}
