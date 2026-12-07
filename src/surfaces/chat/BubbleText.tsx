import type { ComponentProps, CSSProperties, ReactNode } from "react";
import { codeRuns, drawnLines, listColumns } from "../../lib/composerFormat";

/**
 * What the user wrote, drawn as the composer showed it while they wrote it: list markers as bullets or
 * their numbers, nested as they were, and inline code as a pill. Nothing else of markdown: a `#` or a
 * `**` the user typed stays what they typed. `inline` draws the text around the code (its chips).
 */
export function BubbleText({
  text,
  inline,
  ...rest
}: {
  text: string;
  inline: (text: string, key: string) => ReactNode;
} & Omit<ComponentProps<"div">, "children">) {
  const line = (text: string, key: string) =>
    codeRuns(text).map((run, index) =>
      run.code ? (
        <code key={`${key}:${index}`} className="crew-inline-code" data-inline-code>
          {run.text}
        </code>
      ) : (
        inline(run.text, `${key}:${index}`)
      ),
    );
  return (
    <div className="whitespace-pre-wrap" {...rest}>
      {drawnLines(text).map((drawn, index) => {
        // An empty line keeps its height, as it had in the composer.
        if (drawn.kind === "text") return <div key={index}>{drawn.text ? line(drawn.text, String(index)) : <br />}</div>;
        const { item, box } = drawn;
        const { pad, mark } = listColumns(item);
        return (
          <div key={index} className="crew-li" style={{ "--li-pad": pad, "--li-mark": mark } as CSSProperties}>
            <span
              className="cm-li-mark"
              {...(box ? {} : item.label ? {} : { "data-bullet": String(item.depth % 3) })}
              aria-hidden={item.label && !box ? undefined : true}
            >
              {box ? <span className="cm-li-box" {...(/x/i.test(box) ? { "data-done": "" } : {})} /> : item.label}
            </span>
            {line(drawn.text, String(index))}
          </div>
        );
      })}
    </div>
  );
}
