import { Button } from "../../../kit/Button";
import { Card, CardRow } from "../../../kit/Card";
import { Dial } from "../../../kit/Dial";
import { Page, PageHead, PagePart } from "../../../kit/Page";
import { Select, type Option } from "../../../kit/Select";
import { Switch } from "../../../kit/Switch";
import { useMedia } from "../../../kit/useMedia";
import { leftKey } from "../../../lib/left";
import { PHONE } from "../../../lib/media";
import type { SoundId } from "../../../lib/noticePrefs";
import { IS_MAC } from "../../../lib/platform";
import { playSound } from "../../../lib/sounds";
import { chooseKind, chooseNotices, useNoticeChoices } from "../../../state/noticeChoices.pretend";
import type { News } from "../../../state/notices";
import { useBackToWorkspace } from "../back";
import { canShow, showExample } from "./example.pretend";
import { SoundsLook } from "./SoundsLook.pretend";

const KINDS: readonly { id: News["kind"]; name: string }[] = [
  { id: "needs-input", name: "A chat needs an answer" },
  { id: "approval", name: "A chat asks for permission" },
  { id: "done", name: "A chat finishes" },
  { id: "error", name: "A chat fails" },
  { id: "process", name: "A service goes down" },
];
const SOUNDS: readonly Option<SoundId>[] = [
  { value: "none", label: "No sound" },
  { value: "system", label: "System" },
  { value: "pop-up", label: "Pop up" },
  { value: "pop-down", label: "Pop down" },
  { value: "thud", label: "Thud" },
  { value: "bubble", label: "Bubble" },
];
/** Only a Mac has a Dock. */
const ON_ICON = IS_MAC ? "Number on the Dock icon" : "Number on the app icon";
const VOLUMES = Array.from({ length: 11 }, (_, at) => ({ id: `${at * 10}`, label: `${at * 10}%` }));

/** What tells the person that something happened, how it sounds and where it shows. All of it is acted out. */
export default function Notifications() {
  const { enabled, kinds, toasts, badge, volume } = useNoticeChoices();
  const phone = useMedia(PHONE);
  return (
    <Page label="Notifications" of={leftKey("settings", "notifications")} lands>
      <PageHead title="Notifications" {...useBackToWorkspace()}>
        <Switch label="Notifications" on={enabled} onChange={(on) => chooseNotices({ enabled: on })} />
      </PageHead>
      <div className="flex flex-col gap-4 pt-1">
        <PagePart name="Notify when">
          <Card>
            {KINDS.map(({ id, name }) => {
              const kind = kinds[id];
              return (
                <CardRow key={id} name={name} off={!enabled || !kind.enabled}>
                  <Select
                    label={`Sound when ${name.charAt(0).toLowerCase()}${name.slice(1)}`}
                    options={SOUNDS}
                    value={kind.sound}
                    disabled={!enabled || !kind.enabled}
                    className="w-42 in-data-phone:w-32"
                    onChange={(sound) => {
                      chooseKind(id, { sound });
                      playSound(sound, volume, id);
                    }}
                  />
                  <Switch label={name} on={kind.enabled} disabled={!enabled} onChange={(on) => chooseKind(id, { enabled: on })} />
                </CardRow>
              );
            })}
          </Card>
        </PagePart>
        <PagePart name="Sound">
          <Card>
            <CardRow name="Volume" off={!enabled}>
              <Dial inRow label="Volume" steps={VOLUMES} value={`${volume}`} none="" disabled={!enabled} onChange={(next) => chooseNotices({ volume: Number(next) })} onDone={(next) => playSound("pop-up", Number(next), "needs-input")} />
            </CardRow>
          </Card>
        </PagePart>
        {/* Where what it shows doesn't lie over it: at the top on a phone, and else in the corner. */}
        <PagePart
          name="Display"
          actions={
            <Button small disabled={!enabled || canShow(kinds).length === 0} onClick={showExample}>
              Show an example
            </Button>
          }
        >
          <Card>
            <CardRow name="Notices in the app" off={!enabled}>
              <Switch label="Notices in the app" on={toasts} disabled={!enabled} onChange={(on) => chooseNotices({ toasts: on })} />
            </CardRow>
            {!phone && (
              <CardRow name={ON_ICON} off={!enabled}>
                <Switch label={ON_ICON} on={badge} disabled={!enabled} onChange={(on) => chooseNotices({ badge: on })} />
              </CardRow>
            )}
          </Card>
        </PagePart>
      </div>
      <SoundsLook />
    </Page>
  );
}
