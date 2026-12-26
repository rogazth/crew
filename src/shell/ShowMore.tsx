import type { ComponentProps } from "react";
import { Icon } from "../kit/Icon";
import { Row } from "../kit/Row";

/** The end of a long group: the rest of it, or only its first again. */
export function ShowMore({ all, ...rest }: { all: boolean } & Omit<ComponentProps<typeof Row>, "lead" | "name">) {
  return <Row quiet lead={<Icon name={all ? "chevron-up" : "chevron-down"} />} name={all ? "Show less" : "Show more"} aria-expanded={all} {...rest} />;
}
