// Shared lint guardrails for every app in this repo.
//
// Each rule here turns a mistake we never want an agent (or a person) to make
// into a red `npm run lint`, so it fails verify and the PR check instead of
// relying on someone reading the rules file. Add a rule when the same review
// comment comes up twice.
//
// Use from an app's eslint.config.mjs:
//   import { guardrails } from "../tools/eslint/guardrails.mjs";
//   ...guardrails({ kind: "next" })   // or { kind: "vite" }

// Env var names that hold a server secret. Matched against the part of the
// name after any NEXT_PUBLIC_ / VITE_ prefix.
const SECRET_NAME =
  /(SECRET|SERVICE_ROLE|PRIVATE|PASSWORD|TOKEN|API_KEY|ACCESS_CODE|WEBHOOK)/;
const PUBLIC_PREFIX = /^(NEXT_PUBLIC_|VITE_)/;

// A secret pasted straight into code: a Supabase secret key or a JWT.
const SECRET_LITERAL =
  /^(sb_secret_[A-Za-z0-9_-]{8,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,})$/;

/** `process.env.X` or `import.meta.env.X` → "X", else null. */
function envName(node) {
  if (node.type !== "MemberExpression" || node.computed) return null;
  const obj = node.object;
  const isProcessEnv =
    obj.type === "MemberExpression" &&
    !obj.computed &&
    obj.object.type === "Identifier" &&
    obj.object.name === "process" &&
    obj.property.type === "Identifier" &&
    obj.property.name === "env";
  const isImportMetaEnv =
    obj.type === "MemberExpression" &&
    !obj.computed &&
    obj.object.type === "MetaProperty" &&
    obj.property.type === "Identifier" &&
    obj.property.name === "env";
  if (!isProcessEnv && !isImportMetaEnv) return null;
  return node.property.type === "Identifier" ? node.property.name : null;
}

function directives(program) {
  const found = new Set();
  for (const stmt of program.body) {
    if (stmt.type !== "ExpressionStatement" || typeof stmt.directive !== "string") break;
    found.add(stmt.directive);
  }
  return found;
}

const noPublicSecretEnv = {
  meta: {
    type: "problem",
    docs: { description: "A NEXT_PUBLIC_/VITE_ env var is sent to every browser, so it must never hold a secret." },
    schema: [],
    messages: {
      publicSecret:
        "{{name}} is bundled into the browser because of its prefix, but its name says it is a secret. Drop the public prefix and read it only on the server.",
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        const name = envName(node);
        if (!name || !PUBLIC_PREFIX.test(name)) return;
        // The Supabase anon/publishable key is meant to be public.
        if (/(ANON_KEY|PUBLISHABLE_KEY)$/.test(name)) return;
        if (SECRET_NAME.test(name.replace(PUBLIC_PREFIX, ""))) {
          context.report({ node, messageId: "publicSecret", data: { name } });
        }
      },
    };
  },
};

// Next.js: a file that reads a server secret must be impossible to import into
// a client component. `import "server-only"` makes the build fail if it is.
const serverSecretNeedsServerOnly = {
  meta: {
    type: "problem",
    docs: { description: "Files that read server secrets must import \"server-only\" (or be a server action or route file)." },
    schema: [],
    messages: {
      needsServerOnly:
        "This file reads {{name}}. Add `import \"server-only\";` at the top so Next.js refuses to bundle it into the browser.",
      clientSecret: "{{name}} is a server secret and this is a \"use client\" file. Read it in server code and pass only what the UI needs.",
    },
  },
  create(context) {
    const filename = context.filename.replace(/\\/g, "/");
    // Route handlers, the proxy/middleware and instrumentation only ever run on the server.
    const serverEntry = /(^|\/)(route|proxy|middleware|instrumentation)\.[cm]?[jt]sx?$/.test(filename);
    let hasServerOnly = false;
    let dirs = new Set();
    const reads = [];
    return {
      Program(program) {
        dirs = directives(program);
      },
      ImportDeclaration(node) {
        if (node.source.value === "server-only") hasServerOnly = true;
      },
      MemberExpression(node) {
        const name = envName(node);
        if (name && !PUBLIC_PREFIX.test(name) && SECRET_NAME.test(name)) reads.push({ node, name });
      },
      "Program:exit"() {
        for (const { node, name } of reads) {
          if (dirs.has("use client")) {
            context.report({ node, messageId: "clientSecret", data: { name } });
          } else if (!hasServerOnly && !dirs.has("use server") && !serverEntry) {
            context.report({ node, messageId: "needsServerOnly", data: { name } });
          }
        }
      },
    };
  },
};

// Vite: everything under src/ ships to the browser, so it may not read a
// server secret at all.
const noServerSecretInBrowser = {
  meta: {
    type: "problem",
    docs: { description: "Browser code may not read server-only env vars." },
    schema: [],
    messages: {
      browserSecret:
        "{{name}} is server-only, and this file ships to the browser. Use it only in supabase/functions or scripts.",
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        const name = envName(node);
        if (name && !PUBLIC_PREFIX.test(name) && SECRET_NAME.test(name)) {
          context.report({ node, messageId: "browserSecret", data: { name } });
        }
      },
    };
  },
};

const noHardcodedSecret = {
  meta: {
    type: "problem",
    docs: { description: "Never paste a Supabase secret key or a JWT into code." },
    schema: [],
    messages: {
      literal: "This looks like a real secret key. Put it in .env.local (gitignored) and read it from the environment.",
    },
  },
  create(context) {
    const check = (node, value) => {
      if (typeof value === "string" && SECRET_LITERAL.test(value)) {
        context.report({ node, messageId: "literal" });
      }
    };
    return {
      Literal(node) {
        check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.cooked);
      },
    };
  },
};

export const plugin = {
  meta: { name: "3256" },
  rules: {
    "no-public-secret-env": noPublicSecretEnv,
    "server-secret-needs-server-only": serverSecretNeedsServerOnly,
    "no-server-secret-in-browser": noServerSecretInBrowser,
    "no-hardcoded-secret": noHardcodedSecret,
  },
};

// A focused test (`it.only`) silently skips every other test in the run.
const noFocusedTests = [
  "error",
  {
    selector:
      "CallExpression[callee.type='MemberExpression'][callee.object.name=/^(describe|it|test|suite)$/][callee.property.name='only']",
    message: "Remove .only before committing; it silently skips every other test.",
  },
];

/**
 * @param {{ kind: "next" | "vite", browserFiles?: string[] }} options
 *   browserFiles (vite only): globs for code that ships to the browser.
 */
export function guardrails({ kind, browserFiles = ["src/**/*.{ts,tsx,js,jsx}"] }) {
  const configs = [
    {
      name: "3256/guardrails",
      plugins: { 3256: plugin },
      rules: {
        "3256/no-public-secret-env": "error",
        "3256/no-hardcoded-secret": "error",
        "no-restricted-syntax": noFocusedTests,
      },
    },
  ];
  if (kind === "next") {
    configs.push({
      name: "3256/next-server-secrets",
      files: ["**/*.{ts,tsx,js,jsx,mjs}"],
      ignores: ["scripts/**", "tests/**", "e2e/**", "**/*.test.*", "*.config.*"],
      rules: { "3256/server-secret-needs-server-only": "error" },
    });
  }
  if (kind === "vite") {
    configs.push({
      name: "3256/vite-browser-secrets",
      files: browserFiles,
      ignores: ["**/__tests__/**", "**/*.test.*", "**/*.spec.*"],
      rules: { "3256/no-server-secret-in-browser": "error" },
    });
  }
  return configs;
}
