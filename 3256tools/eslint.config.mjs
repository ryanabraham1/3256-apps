import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { guardrails } from "../tools/eslint/guardrails.mjs";

const FUNCTIONS = /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/;

/** Every node inside `node` that runs when it does, so not the bodies of nested functions. */
function* nodesIn(node) {
  yield node;
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") continue;
    for (const child of Array.isArray(value) ? value : [value]) {
      if (typeof child?.type === "string" && !FUNCTIONS.test(child.type)) yield* nodesIn(child);
    }
  }
}

const isGuard = (node) => node?.type === "CallExpression" && node.callee.name === "requirePageUser";

/** `requirePageUser()`, or `Promise.all([...])` with it in the list (one rejection rejects them all). */
function awaitsGuard({ argument }) {
  if (isGuard(argument)) return true;
  return (
    argument.type === "CallExpression" &&
    argument.callee.object?.name === "Promise" &&
    argument.callee.property?.name === "all" &&
    argument.arguments[0]?.type === "ArrayExpression" &&
    argument.arguments[0].elements.some(isGuard)
  );
}

const awaitsProps = ({ argument }) =>
  argument.type === "MemberExpression" && /^(params|searchParams)$/.test(argument.property.name);

/** True when the function awaits requirePageUser() before it awaits or returns anything else. */
function guardedFirst(fn) {
  if (!FUNCTIONS.test(fn?.type) || fn.body.type !== "BlockStatement") return false;
  for (const statement of fn.body.body) {
    const nodes = [...nodesIn(statement)];
    const first = nodes.find((n) => n.type === "ReturnStatement" || n.await || (n.type === "AwaitExpression" && !awaitsProps(n)));
    if (!first) continue;
    // Awaited as a plain statement or a variable's value, so not inside an `if` or a `try`.
    const plain = statement.expression === first || statement.declarations?.some((d) => d.init === first);
    return Boolean(plain && first.type === "AwaitExpression" && awaitsGuard(first));
  }
  return false;
}

// The layout's sign-in redirect doesn't stop a page: Next renders both, and sends the page's data
// along with the redirect. So every signed-in page checks for itself.
const pageNeedsUser = {
  meta: {
    type: "problem",
    docs: { description: "Every page and layout under app/(app) awaits requirePageUser() before anything else." },
    schema: [],
    messages: {
      needsUser:
        "Await requirePageUser() (lib/work-auth) first, alone or in the first Promise.all with this page's reads. The layout's redirect doesn't stop a page from sending its data to someone who isn't signed in.",
    },
  },
  create(context) {
    const functions = new Map();
    const check = (node, fn) => {
      if (!guardedFirst(fn)) context.report({ node, messageId: "needsUser" });
    };
    return {
      Program(program) {
        for (const statement of program.body) {
          const node = statement.declaration ?? statement;
          if (node.type === "FunctionDeclaration" && node.id) functions.set(node.id.name, node);
          if (node.type === "VariableDeclaration") for (const d of node.declarations) functions.set(d.id.name, d.init);
        }
        const page = program.body.find((n) => n.type === "ExportDefaultDeclaration");
        const fn = page?.declaration;
        check(page ?? program, fn?.type === "Identifier" ? functions.get(fn.name) : fn);
        const metadata = functions.get("generateMetadata");
        if (metadata) check(metadata, metadata);
      },
    };
  },
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Repo-wide guardrails: server secrets stay on the server, no focused tests.
  ...guardrails({ kind: "next" }),
  {
    name: "3256tools/signed-in-pages",
    files: ["app/(app)/**/{page,layout}.tsx"],
    plugins: { "3256tools": { rules: { "page-needs-user": pageNeedsUser } } },
    rules: { "3256tools/page-needs-user": "error" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Tesseract.js worker/WASM copied from node_modules by scripts/ocr-assets.mjs.
    "public/ocr/**",
    // Generated upstream viewer, copied by the prebuild script.
    "public/studio/**",
  ]),
]);

export default eslintConfig;
