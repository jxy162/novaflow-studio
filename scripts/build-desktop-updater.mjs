import { build } from "esbuild";

await build({
  entryPoints: ["desktop/updater.ts"],
  outfile: "desktop/updater.bundle.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  sourcemap: false,
  logLevel: "info"
});