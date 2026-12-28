import { useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { familyOf } from "../../../lib/monospaces";
import { DARK, LIGHT } from "../../../lib/terminalPalette";
import { isDark, onLook } from "../../../lib/windowLook";
import { APPEARANCE, useAppearance } from "../../../state/appearance.pretend";

const ASKED = "max-w-[82%] self-end rounded-r3 bg-box px-[13px] py-2";
/** As a chat's own: 23 for 15. */
const CHAT: CSSProperties = { lineHeight: 23 / 15 };
const TERMINAL: CSSProperties = { lineHeight: 1.3 };

/** What is said in a chat, at the size chosen. */
export function ChatSample() {
  const size = useAppearance((state) => state.chatSize);
  return (
    <Sample
      label={`Chat text at ${size} px`}
      className="flex flex-col gap-4 *:flex-none"
      asItCame={{ ...CHAT, fontSize: APPEARANCE.chatSize }}
      style={{ ...CHAT, fontSize: size }}
      before={
        <>
          <p>All of them are in, and the tests run on each push.</p>
          <p>One thing is left: three of them failed on the server, all about dates.</p>
        </>
      }
    >
      <p className={ASKED}>Why do the date tests fail?</p>
      <p>They read the time zone of whoever runs them. I set it in the test and ran them all again: 48 pass.</p>
      <p className={ASKED}>Is it the same in the app?</p>
      <p>No, there it comes with the order. Only the tests were wrong.</p>
    </Sample>
  );
}

/** What a terminal prints, in the font chosen. */
export function TerminalSample() {
  const { terminalFont, terminalSize, ligatures } = useAppearance();
  const colours = useSyncExternalStore(onLook, isDark) ? DARK : LIGHT;
  const say = (colour: keyof typeof LIGHT, words: ReactNode) => <span style={{ color: colours[colour] }}>{words}</span>;
  return (
    <Sample
      label={`Terminal text in ${terminalFont} at ${terminalSize} px`}
      className="font-mono whitespace-pre"
      asItCame={{ ...TERMINAL, fontSize: APPEARANCE.terminalSize }}
      style={{ ...TERMINAL, fontSize: terminalSize, fontFamily: familyOf(terminalFont), fontVariantLigatures: ligatures ? "normal" : "none" }}
      before={
        <>
          {say("blue", "~/shop")} git status --short{"\n"}
          {say("red", " M")} cart.ts{"\n"}
          {say("red", " M")} dates.ts{"\n\n"}
        </>
      }
    >
      {say("blue", "~/shop")} git diff{"\n"}
      {say("red", "- if (count != 0) {")}
      {"\n"}
      {say("green", "+ if (count !== 0) {")}
      {"\n    "}
      {say("magenta", "return")} items.map(one ={">"} one);{"\n\n"}
      {say("blue", "~/shop")} npm test{"\n"}
      {say("green", "✓")} cart {say("brightBlack", "12 ms")}
      {"\n"}
      {say("green", "✓")} dates {say("brightBlack", "8 ms")}
      {"\n\n"}
      {say("blue", "~/shop")} <i className="inline-block h-[1.2em] w-0.5 bg-t1 align-text-bottom" />
    </Sample>
  );
}

type SampleProps = {
  label: string;
  className: string;
  /** As it is before anything is chosen: what gives it its height. */
  asItCame: CSSProperties;
  style: CSSProperties;
  /** What was there earlier: seen where a smaller size leaves room for it. */
  before: ReactNode;
  children: ReactNode;
};

/** As high as what it says takes before anything is chosen, and still whatever its size: it stays at its end, as a chat and a terminal do, and the oldest goes out over the top. */
const Sample = ({ label, className, asItCame, style, before, children }: SampleProps) => (
  <div role="img" aria-label={label} style={style} className="relative overflow-hidden rounded-t-r2">
    <div aria-hidden style={asItCame} className={`invisible px-2 py-4 ${className}`}>
      {children}
    </div>
    <div className="absolute inset-0 flex flex-col justify-end px-2 pb-4 [mask-image:linear-gradient(transparent,#000_16px)]">
      <div className={`flex-none ${className}`}>
        {before}
        {children}
      </div>
    </div>
  </div>
);
