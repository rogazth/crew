import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Card, CardRow } from "../../../kit/Card";
import { Dial } from "../../../kit/Dial";
import { Glide } from "../../../kit/Glide";
import { PagePart } from "../../../kit/Page";
import { Select } from "../../../kit/Select";
import { Switch } from "../../../kit/Switch";
import { useMedia } from "../../../kit/useMedia";
import { PHONE } from "../../../lib/media";
import { setAppearance, useAppearance } from "../../../state/appearance.pretend";
import { COLOR_MODES, setColorMode, useColorMode } from "../../../state/colorMode";
import { bare, CHAT_SIZES, TERMINAL_SIZES, useTerminalFont, useTerminalLetter } from "./options.pretend";
import { ThemeArt } from "./ThemeArt.pretend";

/** A long list opens where the chosen one is. */
const toChosen = (list: HTMLElement | null) => list?.querySelector("[data-checked]")?.scrollIntoView({ block: "nearest" });

/** Each thing shows what it does itself: the theme its picture, a size its letter, a font its name. */
export function Compact() {
  // Null in a browser, which has its own.
  const mode = useColorMode((state) => state.mode);
  const phone = useMedia(PHONE);
  const { chatSize, terminalSize, ligatures } = useAppearance();
  const { fonts, font, joins, choose } = useTerminalFont();
  const letter = useTerminalLetter();
  return (
    <div className="flex max-w-140 flex-col">
      {mode && (
        <PagePart name="Theme">
          <RadioGroup aria-label="Theme" value={mode} onValueChange={setColorMode} className="grid grid-cols-3 gap-3">
            {COLOR_MODES.map(({ id, label }) => (
              <Radio.Root
                key={id}
                value={id}
                className="group/theme flex h-24 flex-col items-center justify-center gap-2.5 rounded-r3 bg-card font-medium text-t2 shadow-lift outline-none transition-[background-color,color,box-shadow] duration-120 hover:text-t1 focus-visible:shadow-[var(--focusring)] data-checked:bg-(--chosen) data-checked:text-t1 data-checked:not-focus-visible:shadow-none"
              >
                <span className="transition-transform duration-200 ease-out group-hover/theme:-translate-y-0.5 motion-reduce:transition-none">
                  <ThemeArt mode={id} size={38} />
                </span>
                {label}
              </Radio.Root>
            ))}
          </RadioGroup>
        </PagePart>
      )}
      <PagePart name="Text size">
        <Card>
          <CardRow name="Chat">
            <Dial inRow ends label="Chat text" letter={{ fontSize: chatSize }} steps={bare(CHAT_SIZES)} value={`${chatSize}`} none="" onChange={(size) => setAppearance({ chatSize: Number(size) })} />
          </CardRow>
          <CardRow name="Terminal">
            <Dial inRow ends label="Terminal text" letter={letter} steps={bare(TERMINAL_SIZES)} value={`${terminalSize}`} none="" onChange={(size) => setAppearance({ terminalSize: Number(size) })} />
          </CardRow>
        </Card>
      </PagePart>
      <PagePart name={phone ? "Terminal" : "Terminal font"}>
        <Card>
          {phone ? (
            <CardRow name="Font">
              <Select fills label="Terminal font" options={fonts} value={font} className="w-42" onChange={choose} />
            </CardRow>
          ) : (
            <RadioGroup aria-label="Terminal font" value={font} onValueChange={choose} ref={toChosen} data-fade className="relative flex max-h-48 flex-col gap-px overflow-y-auto [scrollbar-width:none]">
              <Glide rows />
              {fonts.map((one) => (
                <Radio.Root key={one.value} value={one.value} data-row data-fill="one" style={{ fontFamily: one.font }} className="relative flex h-8.5 flex-none items-center rounded-r2 px-2 text-left text-head outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--t3)]">
                  {one.label}
                </Radio.Root>
              ))}
            </RadioGroup>
          )}
          <CardRow name="Ligatures" off={!joins}>
            <span aria-hidden style={{ ...letter, fontSize: 15 }} className={joins ? "text-t2" : "text-faint"}>
              {"!== => >="}
            </span>
            <Switch label="Ligatures" on={ligatures} disabled={!joins} onChange={(on) => setAppearance({ ligatures: on })} />
          </CardRow>
        </Card>
      </PagePart>
    </div>
  );
}
