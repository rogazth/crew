import migrate from "@oxlint/migrate";
import { defineConfig, type OxlintConfig } from "oxlint";
import eslint from "./eslint.config.js";

/** `npm run lint:quick`: the rules of eslint.config.js as oxlint reads them, for while you edit. `npm run lint` is what decides. */
const config = (await migrate(eslint as never, undefined, { jsPlugins: true })) as OxlintConfig;

// oxlint has no rule that takes selectors: ESLint's own runs in it as a plugin, under another name because it keeps "eslint" for itself.
// Its new name is not the one their eslint-disable gives, so the files that have one are left to ESLint.
const excused = ["src/kit/LookCorner.tsx", "src/kit/PageOver.tsx", "src/kit/view/Word.tsx"];
const selectors = eslint.filter((part) => part.rules?.["no-restricted-syntax"]);

export default defineConfig({
  ...config,
  jsPlugins: [{ name: "eslint-js", specifier: "oxlint-plugin-eslint" }],
  overrides: [
    ...(config.overrides ?? []),
    ...selectors.map((part) => ({ files: part.files as string[], excludeFiles: [...((part.ignores as string[]) ?? []), ...excused], rules: { "eslint-js/no-restricted-syntax": part.rules!["no-restricted-syntax"] as never } })),
    // Reads `a?.b!` as unsafe, which ESLint does not.
    { files: ["src/**/*.test.{ts,tsx}"], rules: { "no-unsafe-optional-chaining": "off" } },
  ],
});
