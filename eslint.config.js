import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

/** The window's layers, from the bottom up (docs/ARCHITECTURE.md, "The window"). Each may import only the ones named. */
const LAYERS = {
  lib: [],
  state: ["lib"],
  kit: ["lib"],
  features: ["lib", "state", "kit"],
  shell: ["lib", "state", "kit", "features"],
};

/** What the compiler says when it gives up on a component. */
const UNREAD = ["react-hooks/todo", "react-hooks/hooks", "react-hooks/invariant", "react-hooks/syntax"];

const HAND_MEMO = "React Compiler memoizes. Write the plain value or function.";

/** One rule per layer: ESLint keeps only the last config of a rule, so everything a layer may not import goes together. */
const layers = Object.entries(LAYERS).map(([layer, below]) => ({
  files: [`src/${layer}/**/*.{ts,tsx}`],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        paths: [
          { name: "react", importNames: ["useMemo", "useCallback", "memo"], message: HAND_MEMO },
          ...(layer === "lib" ? [{ name: "react", message: "lib is plain TypeScript: the window's hooks live in state." }] : []),
        ],
        patterns: Object.keys(LAYERS)
          .filter((other) => other !== layer && !below.includes(other))
          .map((other) => ({ regex: `^(\\.\\./)+${other}(/|$)`, message: `${layer} may not import ${other}.` })),
      },
    ],
  },
}));

export default tseslint.config(
  { ignores: ["dist", "electron-dist", "reference", "target"] },
  {
    files: ["src/**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: { ecmaVersion: 2022, globals: globals.browser },
    plugins: { "react-hooks": reactHooks, "react-refresh": reactRefresh },
    rules: {
      // Errors, all of them: the compiler skips a component that breaks one, silently. The recommended ones leave out those that say so of code
      // it cannot read.
      ...Object.fromEntries([...Object.keys(reactHooks.configs.recommended.rules), ...UNREAD].map((rule) => [rule, "error"])),
      "react-refresh/only-export-components": ["error", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
  ...layers,
);
