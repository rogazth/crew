import type { ComponentProps } from "react";
import { Button } from "../../../kit/Button";
import { Icon } from "../../../kit/Icon";
import "../../../kit/webIcons";
import { addInTailscale } from "./tailscale";
import { TailscaleMark } from "./TailscaleMark";

/** Where a computer is put in the person's Tailscale: a page of theirs, outside. */
export const InTailscale = (props: Pick<ComponentProps<typeof Button>, "look" | "className"> & { "data-first"?: boolean }) => (
  <Button small onClick={addInTailscale} {...props}>
    <TailscaleMark />
    Add in Tailscale
    <Icon name="external" size={13} className={props.look === "main" ? "" : "text-t3"} />
  </Button>
);
