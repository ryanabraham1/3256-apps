import { resolve } from 'node:path';
import { vi } from 'vitest';

type Handler = (req: Request) => Promise<Response>;

/**
 * Load an Edge Function's request handler with a stubbed Deno, so its real code
 * runs locally with no project or keys. The path is computed because tsc covers
 * tests/ but not the Deno code. Each call starts with fresh module state.
 */
export async function loadEdgeHandler(name: string, env: Record<string, string>): Promise<Handler> {
  let handler: Handler | undefined;
  vi.stubGlobal('Deno', {
    env: { get: (key: string) => env[key] },
    serve: (h: Handler) => {
      handler = h;
    },
  });
  vi.resetModules();
  await import(/* @vite-ignore */ resolve(`supabase/functions/${name}/index.ts`));
  if (!handler) throw new Error(`${name} never called Deno.serve`);
  return handler;
}
