import { LookCorner } from "../../../kit/LookCorner";
import { Page, PageHead } from "../../../kit/Page";
import { leftKey } from "../../../lib/left";
import { useBackToWorkspace } from "../back";
import { Compact } from "./Compact.pretend";
import { APPEARANCE_LOOKS, useAppearanceLook } from "./look.pretend";
import { Stage } from "./Stage.pretend";

/** How the window looks and reads. The theme is the real one; the rest is acted out. */
export default function Appearance() {
  const look = useAppearanceLook((state) => state.look);
  return (
    <Page label="Appearance" of={leftKey("settings", "appearance")} lands>
      <PageHead title="Appearance" {...useBackToWorkspace()} />
      {look === "stage" ? <Stage /> : <Compact />}
      <LookCorner options={APPEARANCE_LOOKS} value={look} className="w-32" onChange={(next) => useAppearanceLook.setState({ look: next })} />
    </Page>
  );
}
