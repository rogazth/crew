import type { ReactNode } from "react";
import { Card, CardRow } from "../../../kit/Card";
import { Dial } from "../../../kit/Dial";
import { Page, PageHead, PagePart } from "../../../kit/Page";
import { PictureChoice } from "../../../kit/PictureChoice";
import { Select } from "../../../kit/Select";
import { Switch } from "../../../kit/Switch";
import { useMedia } from "../../../kit/useMedia";
import { leftKey } from "../../../lib/left";
import { PHONE } from "../../../lib/media";
import { monospacesHere, SYSTEM_FONT } from "../../../lib/monospaces";
import { setAppearance, useAppearance } from "../../../state/appearance.pretend";
import { COLOR_MODES, setColorMode, useColorMode } from "../../../state/colorMode";
import { useBackToWorkspace } from "../back";
import { ChatSample, TerminalSample } from "./Samples.pretend";
import { WindowPicture } from "./WindowPicture.pretend";

const sizes = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => ({ id: `${from + at}`, label: `${from + at} px` }));
const CHAT_SIZES = sizes(12, 20);
const TERMINAL_SIZES = sizes(10, 20);

/** How the window looks and reads. The theme is the real one; the rest is acted out. */
export default function Appearance() {
  // Null in a browser, which has its own.
  const mode = useColorMode((state) => state.mode);
  const phone = useMedia(PHONE);
  const { chatSize } = useAppearance();
  return (
    <Page label="Appearance" of={leftKey("settings", "appearance")} lands>
      <PageHead title="Appearance" {...useBackToWorkspace()} />
      <div className="flex flex-col gap-4 pt-1">
        {mode && (
          <PagePart name="Theme">
            <PictureChoice label="Theme" options={COLOR_MODES.map((one) => ({ ...one, picture: <WindowPicture mode={one.id} /> }))} value={mode} onChange={setColorMode} />
          </PagePart>
        )}
        <PagePart name="Chat">
          <Sampled sample={<ChatSample />}>
            <CardRow name="Text size">
              <Dial inRow label="Text size" steps={CHAT_SIZES} value={`${chatSize}`} none="" onChange={(size) => setAppearance({ chatSize: Number(size) })} />
            </CardRow>
          </Sampled>
        </PagePart>
        {/* A phone has none. */}
        {!phone && <TerminalPart />}
      </div>
    </Page>
  );
}

function TerminalPart() {
  const { terminalFont, terminalSize, ligatures } = useAppearance();
  const fonts = monospacesHere();
  const joins = (name: string) => (fonts.find((font) => font.name === name) ?? SYSTEM_FONT).joins;
  return (
    <PagePart name="Terminal">
      <Sampled sample={<TerminalSample />}>
        <CardRow name="Font">
          <Select label="Font" options={fonts.map(({ name }) => ({ value: name, label: name }))} value={terminalFont} className="w-42" onChange={(font) => setAppearance({ terminalFont: font, ligatures: ligatures && joins(font) })} />
        </CardRow>
        <CardRow name="Text size">
          <Dial inRow label="Text size" steps={TERMINAL_SIZES} value={`${terminalSize}`} none="" onChange={(size) => setAppearance({ terminalSize: Number(size) })} />
        </CardRow>
        {/* The font may have none. */}
        <CardRow name="Ligatures" off={!joins(terminalFont)}>
          <Switch label="Ligatures" on={ligatures} disabled={!joins(terminalFont)} onChange={(on) => setAppearance({ ligatures: on })} />
        </CardRow>
      </Sampled>
    </PagePart>
  );
}

/** What is chosen, and beside it how it comes out. */
const Sampled = ({ sample, children }: { sample: ReactNode; children: ReactNode }) => (
  <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @min-[760px]:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
    <Card className="self-start">{children}</Card>
    {sample}
  </div>
);
