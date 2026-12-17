import { mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { build } from "esbuild";

// Bundles mcp/stdio.ts (the stdio <-> Streamable HTTP bridge) into a single
// self-contained CommonJS file under desktop/runtime/mcp/. The desktop runtime
// is copied wholesale into the installer as extraResources, so the bridge is
// available to stdio-only MCP clients via NOVAFLOW_DESKTOP_EXECUTABLE +
// NOVAFLOW_DESKTOP_MCP_STDIO.
//
// Run AFTER scripts/build-desktop-runtime.mjs (that script wipes
// desktop/runtime) and after `pnpm install` so the SDK is available.
//
// Everything is bundled (no runtime node_modules lookup is needed); only
// Node.js built-ins stay external (esbuild's `platform: "node"` default).

const root = process.cwd();
const entry = resolve(root, "mcp/stdio.ts");
const outfile = resolve(root, "desktop/runtime/mcp/stdio.cjs");

mkdirSync(dirname(outfile), { recursive: true });

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  // Bundle every dependency (MCP SDK + its pure-JS deps); only Node built-ins
  // remain external. The bridge must run with just the Electron executable and
  // this single file.
  external: [],
  minify: false,
  sourcemap: false,
  legalComments: "none",
  logLevel: "info"
});

const size = statSync(outfile).size;
if (size < 10_000) {
  throw new Error(`MCP stdio bundle looks incomplete (${size} bytes): ${outfile}`);
}
console.log(`MCP stdio bridge built at ${outfile} (${(size / 1024).toFixed(1)} KiB)`);
