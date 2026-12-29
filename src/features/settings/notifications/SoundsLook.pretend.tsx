import { Button } from "../../../kit/Button";
import { LookCorner } from "../../../kit/LookCorner";
import { NOTICE_DEFAULTS, type NoticeKind } from "../../../lib/noticePrefs";
import { chooseFamily, FAMILIES, useSoundFamily } from "../../../lib/soundFamily.pretend";
import { playSound } from "../../../lib/sounds";
import { useNoticeChoices } from "../../../state/noticeChoices.pretend";

const NEWS: { id: NoticeKind; name: string }[] = [
  { id: "needs-input", name: "Question" },
  { id: "approval", name: "Permission" },
  { id: "done", name: "Finished" },
  { id: "error", name: "Failed" },
  { id: "process", name: "Service down" },
  { id: "bell", name: "Terminal bell" },
];

/** To hear the families of sounds there are to choose from, one press for each kind of news. Once one is chosen this file goes, with
 *  lib/soundFamily.pretend.ts, assets/sounds/families and `trySounds` of lib/sounds.ts. */
export function SoundsLook() {
  const family = useSoundFamily((state) => state.family);
  const hear = (news: NoticeKind) => playSound(NOTICE_DEFAULTS.kinds[news].sound, useNoticeChoices.getState().volume, news);
  return (
    <LookCorner
      options={FAMILIES}
      value={family}
      className="w-32"
      atTop
      onChange={(next) => {
        chooseFamily(next);
        hear("done");
      }}
    >
      <div role="group" aria-label="Hear" className="flex flex-wrap items-center">
        {NEWS.map(({ id, name }) => (
          <Button key={id} small look="quiet" onClick={() => hear(id)}>
            {name}
          </Button>
        ))}
      </div>
    </LookCorner>
  );
}
