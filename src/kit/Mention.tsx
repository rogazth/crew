import type { ReactNode } from "react";
import "./mention.css";

type MentionProps = {
  name: string;
  /** Who or what it is, small: a face, a mark, an icon. */
  picture: ReactNode;
  /** What it is written with. It is there to be copied, and not seen. */
  sign?: "@" | "/";
  title?: string;
  onPress?: () => void;
};

/** Someone or something named in a line of words, as one thing. It is no taller than the line. */
export function Mention({ name, picture, sign = "@", title, onPress }: MentionProps) {
  return (
    <span
      className="mention"
      title={title}
      {...(onPress && {
        role: "link",
        tabIndex: 0,
        onClick: (event) => {
          event.stopPropagation();
          onPress();
        },
        onKeyDown: (event) => event.key === "Enter" && onPress(),
      })}
    >
      <span aria-hidden className="mention-picture">
        {picture}
      </span>
      <span className="mention-sign">{sign}</span>
      <span className="mention-name">{name}</span>
    </span>
  );
}
