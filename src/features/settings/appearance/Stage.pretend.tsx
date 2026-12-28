import { Card, CardRow } from "../../../kit/Card";
import { Dial } from "../../../kit/Dial";
import { Segmented } from "../../../kit/Segmented";
import { Select } from "../../../kit/Select";
import { Switch } from "../../../kit/Switch";
import { useMedia } from "../../../kit/useMedia";
import { PHONE } from "../../../lib/media";
import { setAppearance, useAppearance } from "../../../state/appearance.pretend";
import { COLOR_MODES, setColorMode, useColorMode } from "../../../state/colorMode";
import { CHAT_SIZES, TERMINAL_SIZES, useTerminalFont, useTerminalLetter } from "./options.pretend";
import { Sample } from "./Sample.pretend";
import "./stage.css";

/** One window, small, where all that is chosen is seen, and under it what is chosen. A row in use leaves clear in it what it is of (stage.css). */
export function Stage() {
  // Null in a browser, which has its own.
  const mode = useColorMode((state) => state.mode);
  const phone = useMedia(PHONE);
  const { chatSize, terminalSize, ligatures } = useAppearance();
  const { fonts, font, joins, choose } = useTerminalFont();
  const letter = useTerminalLetter();
  return (
    <div className="stage flex flex-col gap-4 pt-4">
      <Sample phone={phone} />
      <Card>
        {mode && (
          <CardRow name="Theme">
            <Segmented label="Theme" options={COLOR_MODES} value={mode} onChange={setColorMode} />
          </CardRow>
        )}
        <CardRow name="Chat text" data-of="chat">
          <Dial inRow label="Chat text" steps={CHAT_SIZES} value={`${chatSize}`} none="" onChange={(size) => setAppearance({ chatSize: Number(size) })} />
        </CardRow>
        <CardRow name="Terminal font" data-of="terminal">
          <Select fills label="Terminal font" options={fonts} value={font} className="w-42" onChange={choose} />
        </CardRow>
        <CardRow name="Terminal text" data-of="terminal">
          {/* A phone has no terminal to see it in. */}
          <Dial inRow label="Terminal text" letter={phone ? letter : undefined} steps={TERMINAL_SIZES} value={`${terminalSize}`} none="" onChange={(size) => setAppearance({ terminalSize: Number(size) })} />
        </CardRow>
        <CardRow name="Ligatures" off={!joins} data-of="terminal">
          <Switch label="Ligatures" on={ligatures} disabled={!joins} onChange={(on) => setAppearance({ ligatures: on })} />
        </CardRow>
      </Card>
    </div>
  );
}
