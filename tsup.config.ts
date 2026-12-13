import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    "worker/index": "worker/index.ts",
    "scripts/migrate": "scripts/migrate.ts"
  },
  outDir: "dist",
  format: ["cjs"],
  platform: "node",
  target: "node22",
  bundle: true,
  splitting: false,
  sourcemap: true,
  clean: true,
  external: ["pg-native", "sharp"],
  noExternal: [/^(?!sharp($|\/)).*/]
});
