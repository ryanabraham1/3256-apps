import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import { guardrails } from "../tools/eslint/guardrails.mjs";

// Deliberately small to start: only rules that pass today and catch real bugs.
// Add a rule when the same mistake shows up twice in review, and fix the code
// before turning it on, so lint stays green.
export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "dev-dist/**",
      "coverage/**",
      "artifacts/**",
      "playwright-report/**",
      "test-results/**",
      "public/**",
      "node_modules/**",
    ],
  },
  {
    files: ["**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    languageOptions: {
      parser: tseslint.parser,
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node },
    },
    linterOptions: { reportUnusedDisableDirectives: "off" },
    // Registered so existing `eslint-disable` comments for these rules resolve.
    plugins: { "react-hooks": reactHooks, "@typescript-eslint": tseslint.plugin },
    rules: {
      // Hooks called conditionally or in loops break React state silently.
      "react-hooks/rules-of-hooks": "error",
    },
  },
  // Repo-wide guardrails: everything in src/ ships to the browser, so it may
  // not read server-only secrets; no pasted keys; no focused tests.
  ...guardrails({ kind: "vite" }),
);
