const isDarkRule = (rule: CSSRule) => rule instanceof CSSMediaRule && rule.conditionText.replaceAll(" ", "") === "(prefers-color-scheme:dark)";
/** What the build puts around a token, or what comes after one of those: it is still the root's. */
const isPart = (rule: CSSRule) => rule instanceof CSSLayerBlockRule || rule instanceof CSSSupportsRule || rule.constructor.name === "CSSNestedDeclarations";

function gather(rule: CSSRule, dark: boolean, root: boolean, into: Record<string, string>) {
  const within = root || (rule instanceof CSSStyleRule && rule.selectorText === ":root");
  if (!within && !isPart(rule) && !(dark && isDarkRule(rule))) return;
  if (isDarkRule(rule) && !dark) return;
  const { style, cssRules } = rule as Partial<CSSStyleRule>;
  if (within && style) for (const name of Array.from(style).filter((name) => name.startsWith("--"))) into[name] = style.getPropertyValue(name);
  for (const inner of cssRules ?? []) gather(inner, dark, within, into);
}

/** The window's own tokens (styles/tokens.css) in light or in dark, whichever it is in: for a picture of the one it is not. */
export function lookTokens(dark: boolean): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const sheet of document.styleSheets) for (const rule of sheet.cssRules) gather(rule, dark, false, tokens);
  return tokens;
}
