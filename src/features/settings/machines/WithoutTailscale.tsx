import { useState } from "react";
import { Button } from "../../../kit/Button";
import { Empty } from "../../../kit/Empty";
import type { TailscaleLack } from "../../../state/tailscaleHere";
import { Drawing } from "../drawings/Drawing";
import { getTailscale, signInToTailscale } from "../network/tailscale";
import { Waiting } from "../network/Waiting";

type Lack = Exclude<TailscaleLack, "nothing">;
const WAYS: Record<Lack, { words: string; go: () => void }> = {
  missing: { words: "Install Tailscale", go: getTailscale },
  signedOut: { words: "Sign in to Tailscale", go: signInToTailscale },
};

/** All there is in Devices until this computer is in the person's Tailscale: what it is for, and the way to it. From one lack to the next only the
 *  button's words change, and once there is none the page goes on by itself. */
export function WithoutTailscale({ lack }: { lack: Lack }) {
  const [opened, setOpened] = useState<Lack | null>(null);
  const { words, go } = WAYS[lack];
  const waits = opened === lack;
  return (
    <Empty of="page" lead={<Drawing of="computers" />} title="Connect your computers and your phone">
      {/* As wide with one word as with the other. */}
      <Button
        look={waits ? "raised" : "main"}
        className="min-w-42"
        onClick={() => {
          setOpened(lack);
          go();
        }}
      >
        {words}
      </Button>
      {/* Its room is there before it is, so nothing moves. */}
      <span className="h-8">{waits && <Waiting />}</span>
    </Empty>
  );
}
