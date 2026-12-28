// A finger leaves :hover on what it tapped, until it taps somewhere else. So no :hover of the window's CSS, ours, Tailwind's or a
// library's, holds without a mouse: each rule that says it is left as it is for one, and said again for the rest with a :hover that
// matches nothing. In the rest of such a rule (`:focus-visible`, `[data-lit]`, `:not(:hover)`) nothing changes.
const MOUSE = "(hover: hover) and (pointer: fine)";
/** Not the `hover:` in the name of a Tailwind class, which is written `\:hover`. */
const HOVER = /(?<!\\):hover(?![\w-])/g;
/** It matches nothing, and weighs what :hover does. */
const NEVER = ":not(*, .never)";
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
      rest.selector = rule.selector.replace(HOVER, NEVER);
      const others = WITHOUT.test(rule.selector) ? new AtRule({ name: "media", params: `not all and ${MOUSE}` }) : null;
      mouse.append(rule.clone());
      others?.append(rest);
      rule.replaceWith(...(others ? [mouse, others] : [mouse]));
    }
  },
};
