// A finger leaves :hover on what it tapped, until it taps somewhere else. So no :hover of the window's CSS, ours, Tailwind's or a
// library's, holds without a mouse: each rule that says it is left as it is for one, and said again for the rest for what a finger is pressing
// (`data-held`, src/shell/phone/press.ts), so a thing lights under it as it does under a pointer. What changes something around it (`:has`), or
// how it is with no pointer (`:not`), matches nothing there. In the rest of such a rule (`:focus-visible`, `[data-lit]`) nothing changes.
const MOUSE = "(hover: hover) and (pointer: fine)";
/** Not the `hover:` in the name of a Tailwind class, which is written `\:hover`. */
const HOVER = /(?<!\\):hover(?![\w-])/g;
/** It weighs what :hover does. */
const HELD = "[data-held]";
/** It matches nothing, and weighs the same. */
const NEVER = ":not(*, .never)";
/** What a finger does in the place of the `:hover` at `at`. */
function touched(selector: string, at: number): string {
  if (/::[\w-]+$/.test(selector.slice(0, at))) return NEVER;
  let open = 0;
  for (let i = at - 1; i >= 0; i--) {
    if (selector[i] === ")") open++;
    else if (selector[i] === "(" && --open < 0) {
      if (/:(has|not)$/.test(selector.slice(0, i))) return NEVER;
      open = 0;
    }
  }
  return HELD;
}
/** With one of these a selector may match with nothing under the pointer. Without, its copy would never match, and is not made. */
const WITHOUT = /,|:(is|where|not|has)\(/;

type Rule = { selector: string; parent?: unknown; clone(): Rule; replaceWith(...nodes: unknown[]): void };
type AtRule = { append(node: Rule): void };

export const mouseHover = {
  postcssPlugin: "crew:mouse-hover",
  OnceExit(root: { walkRules(each: (rule: Rule) => void): void }, { AtRule }: { AtRule: new (of: { name: string; params: string }) => AtRule }) {
    const said: Rule[] = [];
    root.walkRules((rule) => void (rule.selector.search(HOVER) >= 0 && said.push(rule)));
    // The inner ones first, so a copy of a rule that has others in it takes them as they end up.
    for (const rule of said.reverse()) {
      const mouse = new AtRule({ name: "media", params: MOUSE });
      const rest = rule.clone();
      rest.selector = rule.selector.replace(HOVER, (_, at: number) => touched(rule.selector, at));
      const others = WITHOUT.test(rule.selector) || rest.selector.includes(HELD) ? new AtRule({ name: "media", params: `not all and ${MOUSE}` }) : null;
      mouse.append(rule.clone());
      others?.append(rest);
      rule.replaceWith(...(others ? [mouse, others] : [mouse]));
    }
  },
};
