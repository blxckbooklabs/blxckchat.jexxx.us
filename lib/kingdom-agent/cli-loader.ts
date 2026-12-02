import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const moduleCache = new Map<string, Promise<unknown>>();

/** Resolve built @jexxxus/cli dist: monorepo sibling → installed npm package → vendored fallback. */
export function cliDistRoot(): string {
  const cwd = process.cwd();
  const candidates = [
    path.resolve(cwd, "..", "jexxx.us-cli", "dist"),
    path.resolve(cwd, "node_modules", "@jexxxus", "cli", "dist"),
    path.resolve(cwd, "vendor", "jexxxus-cli", "dist"),
  ];

  for (const root of candidates) {
    if (fs.existsSync(path.join(root, "index.js"))) {
      return root;
    }
  }

  throw new Error(
    "@jexxxus/cli dist not found. Install `@jexxxus/cli` via npm, run `bash scripts/vendor-jexxxus-cli.sh`, or keep ../jexxx.us-cli built in the monorepo.",
  );
}

/** Load a built jexxx.us-cli dist module at runtime (not webpack-bundled). */
export function loadCliModule<T>(relativePath: string): Promise<T> {
  const cached = moduleCache.get(relativePath);
  if (cached) return cached as Promise<T>;

  const href = pathToFileURL(path.join(cliDistRoot(), relativePath)).href;
  // Bypass Next/Turbopack static import analysis — load ESM from disk at runtime.
  const runtimeImport = new Function(
    "specifier",
    "return import(specifier)",
  ) as (specifier: string) => Promise<T>;
  const promise = runtimeImport(href);
  moduleCache.set(relativePath, promise);
  return promise;
}