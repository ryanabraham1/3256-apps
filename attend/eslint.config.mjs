import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { guardrails } from "../tools/eslint/guardrails.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Repo-wide guardrails: server secrets stay on the server, no focused tests.
  ...guardrails({ kind: "next" }),
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
