import { useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { familyOf } from "../../../lib/monospaces";
import { DARK, LIGHT } from "../../../lib/terminalPalette";
import { isDark, onLook } from "../../../lib/windowLook";
import { useAppearance } from "../../../state/appearance.pretend";

/** Where a sample is: as high whatever its size, so nothing under it moves. What has no room goes out little by little. */
const PLACE = "min-w-0 overflow-hidden rounded-r3 bg-card text-t1 shadow-lift";
const FADES = "h-full overflow-hidden p-4 [mask-image:linear-gradient(#000_calc(100%-32px),transparent)]";
const ASKED = "max-w-[82%] self-end rounded-r3 bg-box px-[13px] py-2";

/** What is said in a chat, at the size chosen. */
export function ChatSample() {
  const size = useAppearance((state) => state.chatSize);
  // As the chat's own: 23 for 15.
  return (
    <div role="img" aria-label={`Chat text at ${size} px`} style={{ fontSize: size, lineHeight: 23 / 15 }} className={`${PLACE} h-60`}>
      <div className={`${FADES} flex flex-col gap-4 *:flex-none`}>
        <p className={ASKED}>Why do the date tests fail?</p>
        <p>They read the time zone of whoever runs them. I set it in the test and ran them all again: 48 pass.</p>
        <p className={ASKED}>Is it the same in the app?</p>
        <p>No, there it comes with the order. Only the tests were wrong.</p>
      </div>
    </div>
  );
}

/** What a terminal prints, in the font chosen. */
export function TerminalSample() {
  const { terminalFont, terminalSize, ligatures } = useAppearance();
  const colours = useSyncExternalStore(onLook, isDark) ? DARK : LIGHT;
  const say = (colour: keyof typeof LIGHT, words: ReactNode) => <span style={{ color: colours[colour] }}>{words}</span>;
  const look: CSSProperties = { fontFamily: familyOf(terminalFont), fontSize: terminalSize, lineHeight: 1.3, fontVariantLigatures: ligatures ? "normal" : "none" };
  return (
    <div role="img" aria-label={`Terminal text in ${terminalFont} at ${terminalSize} px`} className={`${PLACE} h-64`}>
      <pre style={look} className={FADES}>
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
      </pre>
    </div>
  );
}
