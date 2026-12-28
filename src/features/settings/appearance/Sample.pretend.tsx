import { useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { Icon } from "../../../kit/Icon";
import { Mark } from "../../../kit/Mark";
import { WorkspaceTile } from "../../../kit/WorkspaceTile";
import { bloubOf } from "../../../lib/bloubSet";
import { lookTokens } from "../../../lib/lookTokens";
import { DARK, LIGHT } from "../../../lib/terminalPalette";
import { isCalm, isDark, onLook } from "../../../lib/windowLook";
import { useAppearance } from "../../../state/appearance.pretend";
import { BotFace, SeedFace } from "../../../state/BotFace";
import { useLastLine } from "../../../state/lastLine";
import { useSessions } from "../../../state/sessions";
import { useWorkspaceLook } from "../../../state/workspaceRows";
import { useWorkspaces } from "../../../state/workspaces";
import { useTerminalLetter } from "./options.pretend";

const NONE: readonly string[] = [];
/** As many as there is room for. */
const BOTS = 5;

/** For a workspace that has none. */
const OTHERS = [
  { name: "Juno", line: "48 pass." },
  { name: "Otto", line: "The invoice is sent." },
  { name: "Wren", line: "Two links were broken." },
  { name: "Milo", line: "Done." },
];

/** The window with a bot's chat and a terminal open, small, in what is chosen. It turns light or dark from one side to the other. */
export function Sample({ phone }: { phone: boolean }) {
  const dark = useSyncExternalStore(onLook, isDark);
  const { chatSize, terminalFont, terminalSize } = useAppearance();
  const [is, setIs] = useState(dark);
  /** Drawn over it until it is gone: how it was. */
  const [was, setWas] = useState<boolean | null>(null);
  if (is !== dark) {
    setIs(dark);
    setWas(isCalm() ? null : is);
  }
  const Drawn = phone ? Phone : Window;
  const label = `Chat text at ${chatSize} px${phone ? "" : `, terminal text in ${terminalFont} at ${terminalSize} px`}`;
  return (
    <div role="img" aria-label={label} className="relative isolate h-87 flex-none overflow-hidden rounded-r3 text-t1 shadow-lift select-none in-data-phone:h-100">
      <Drawn dark={dark} />
      {was !== null && (
        <div key={`${was}`} onAnimationEnd={({ animationName }) => animationName === "stage-was" && setWas(null)} style={{ ...lookTokens(was), colorScheme: was ? "dark" : "light", color: "var(--t1)" } as CSSProperties} className="stage-was absolute inset-0">
          <Drawn dark={was} />
        </div>
      )}
    </div>
  );
}

type DrawnProps = { dark: boolean };

function Window({ dark }: DrawnProps) {
  const activeId = useWorkspaces((state) => state.activeId) ?? "";
  const workspace = useWorkspaceLook(activeId);
  const bots = useSessions((state) => state.lists[activeId]?.bots ?? NONE);
  return (
    <div className="flex size-full gap-1.5 bg-ground p-1.5">
      <div data-pane="side" className="flex w-44 flex-none flex-col overflow-hidden">
        <span className="flex h-9 flex-none items-center gap-1.5 px-1.5 text-head font-medium">
          {workspace && <WorkspaceTile workspace={workspace} size={18} />}
          <span className="min-w-0 truncate">{workspace?.name}</span>
        </span>
        <span className="px-1.5 pt-2.5 pb-1 text-small font-medium text-quiet">Bots</span>
        {bots.length === 0 && OTHERS.map((bot, at) => <BotLine key={bot.name} {...bot} on={at === 0} face={<SeedFace face={bloubOf(bot.name)} size={30} />} />)}
        {bots.slice(0, BOTS).map((id, at) => (
          <Bot key={id} id={id} on={at === 0} />
        ))}
      </div>
      <Pane of="chat" lead={<FirstFace id={bots[0]} size={18} />} name={<FirstName id={bots[0]} />}>
        <Chat id={bots[0]} />
      </Pane>
      <Pane of="terminal" lead={<Icon name="command" size={15} />} name="shop">
        <Terminal dark={dark} />
      </Pane>
    </div>
  );
}

function Phone() {
  const bot = useSessions((state) => state.lists[useWorkspaces.getState().activeId ?? ""]?.bots[0]);
  return (
    <div data-pane="chat" data-alone className="flex size-full flex-col bg-sheet">
      <span className="flex h-11 flex-none items-center justify-center gap-2 text-head font-medium">
        <FirstFace id={bot} size={20} />
        <FirstName id={bot} />
        <Icon name="chevron-down" size={14} className="text-faint" />
      </span>
      <Chat id={bot} />
    </div>
  );
}

const FirstFace = ({ id, size }: { id: string | undefined; size: number }) => (id ? <BotFace sessionId={id} size={size} /> : <SeedFace face={bloubOf(OTHERS[0]!.name)} size={size} />);
const FirstName = ({ id }: { id: string | undefined }) => useSessions((state) => state.rows[id ?? ""]?.name) ?? OTHERS[0]!.name;

function Bot({ id, on }: { id: string; on: boolean }) {
  const name = useSessions((state) => state.rows[id]?.name ?? "");
  return <BotLine name={name} line={useLastLine(id)} on={on} face={<BotFace sessionId={id} size={30} />} />;
}

/** As the sidebar's (shell/BotRow.tsx), without its lights. */
const BotLine = ({ name, line, on, face }: { name: string; line: string; on: boolean; face: ReactNode }) => (
  <span className={`flex h-12 flex-none items-center gap-2 rounded-r2 px-1.5 ${on ? "bg-on" : ""}`}>
    {face}
    <span className="flex min-w-0 flex-1 flex-col">
      <span className={`truncate ${on ? "text-t1" : "text-t2"}`}>{name}</span>
      {line && <span className="truncate text-small text-t3">{line}</span>}
    </span>
  </span>
);

const Pane = ({ of, lead, name, children }: { of: "chat" | "terminal"; lead: ReactNode; name: ReactNode; children: ReactNode }) => (
  <div data-pane={of} className={`flex min-w-0 flex-col overflow-hidden rounded-r3 bg-sheet shadow-[inset_0_0_0_1px_var(--line)] ${of === "chat" ? "flex-[5]" : "flex-[4]"}`}>
    <span className="flex h-9 flex-none items-center px-1">
      <span className="flex h-7 min-w-0 items-center gap-1.5 rounded-r2 bg-card px-2 shadow-lift">
        <span className="flex-none text-quiet">{lead}</span>
        <span className="min-w-0 truncate">{name}</span>
      </span>
    </span>
    {children}
  </div>
);

/** It stays at its end whatever its size, as a chat and a terminal do, and the oldest goes out over the top. */
const AtEnd = ({ className, style, children }: { className: string; style: CSSProperties; children: ReactNode }) => (
  <div className="relative min-h-0 flex-1 overflow-hidden [mask-image:linear-gradient(transparent,#000_16px)]">
    <div style={style} className={`absolute inset-x-0 bottom-0 ${className}`}>
      {children}
    </div>
  </div>
);

const ASKED = "max-w-[82%] self-end rounded-r3 bg-box px-[13px] py-2";
const SAID = "max-w-[88%] self-start rounded-r3 bg-card px-[13px] py-2 shadow-lift";

function Chat({ id }: { id: string | undefined }) {
  const size = useAppearance((state) => state.chatSize);
  /** As a chat's own: 23 for 15. */
  const letter: CSSProperties = { fontSize: size, lineHeight: 23 / 15 };
  return (
    <>
      <AtEnd style={letter} className="flex flex-col gap-3 px-3 pb-4 *:flex-none">
        <p className={ASKED}>Are the tests in?</p>
        <p className={`${SAID} ml-7.5`}>All of them, and they run on each push. Three failed on the server.</p>
        <p className={ASKED}>Why do they fail?</p>
        <div className="flex items-end gap-2">
          <span className="flex-none">
            <FirstFace id={id} size={22} />
          </span>
          <p className={`${SAID} rounded-bl-[5px]`}>They read the time zone of whoever runs them. I set it in the test: 48 pass.</p>
        </div>
      </AtEnd>
      <div className="flex-none px-2 pb-2">
        <div className="rounded-[14px] bg-card p-2 pl-3 shadow-lift">
          <p style={letter} className="text-t3">
            Write a message
          </p>
          <span className="mt-1.5 flex items-center gap-1.5 text-label text-t2">
            <Icon name="plus" size={16} className="text-quiet" />
            <span className="ml-auto flex items-center gap-1.5">
              <Mark provider="claude" />
              <span className="font-medium text-t1">Opus 5.5</span>
            </span>
            <span className="grid size-7 place-items-center rounded-r2 bg-ink text-onink">
              <Icon name="send" size={15} />
            </span>
          </span>
        </div>
      </div>
    </>
  );
}

function Terminal({ dark }: DrawnProps) {
  const colours = dark ? DARK : LIGHT;
  const say = (colour: keyof typeof LIGHT, words: ReactNode) => <span style={{ color: colours[colour] }}>{words}</span>;
  return (
    <AtEnd style={{ ...useTerminalLetter(), lineHeight: 1.3 }} className="px-3.5 pb-3 whitespace-pre">
      {say("blue", "~/shop")} git status --short{"\n"}
      {say("red", " M")} cart.ts{"\n"}
      {say("red", " M")} dates.ts{"\n\n"}
      {say("blue", "~/shop")} git diff{"\n"}
      {say("red", "- if (count != 0) {")}
      {"\n"}
      {say("green", "+ if (count !== 0) {")}
      {"\n    "}
      {say("magenta", "return")} (row) ={">"} row.id;{"\n\n"}
      {say("blue", "~/shop")} npm test{"\n"}
      {say("green", "✓")} cart {say("brightBlack", "12 ms")}
      {"\n"}
      {say("green", "✓")} dates {say("brightBlack", "8 ms")}
      {"\n\n"}
      {say("blue", "~/shop")} <i className="inline-block h-[1.2em] w-[0.6em] bg-t1 align-text-bottom" />
    </AtEnd>
  );
}
