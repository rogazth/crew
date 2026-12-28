import { useState } from "react";
import { Button } from "../../../kit/Button";
import { Empty } from "../../../kit/Empty";
import { Drawing } from "../drawings/Drawing";
import { getTailscale } from "../network/tailscale";
import { Waiting } from "../network/Waiting";

/** All there is in Devices until Tailscale is on this computer: what it is for, and the way to it. Once it is there, the page goes on by itself. */
export function WithoutTailscale() {
  const [opened, setOpened] = useState(false);
  return (
    <Empty of="page" lead={<Drawing of="computers" />} title="Connect your computers and your phone">
      <Button
        look={opened ? "raised" : "main"}
        onClick={() => {
          setOpened(true);
          getTailscale();
        }}
      >
        Install Tailscale
      </Button>
      {/* Its room is there before it is, so nothing moves. */}
      <span className="h-8">{opened && <Waiting />}</span>
    </Empty>
  );
}
