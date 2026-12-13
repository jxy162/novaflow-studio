import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  copyFileSync,
  lstatSync,
  statSync,
  realpathSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve as resolvePath } from "node:path";
import { resolve } from "node:path";
import { build as esbuild } from "esbuild";
import ffmpegPath from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";

const root = process.cwd();
const require = createRequire(import.meta.url);
const runtime = resolve(root, "desktop/runtime");
const standalone = resolve(root, ".next/standalone");
const standaloneModules = join(standalone, "node_modules");
const serverDir = join(runtime, "server");

rmSync(runtime, { recursive: true, force: true });
mkdirSync(runtime, { recursive: true });
if (!existsSync(standalone)) throw new Error("Missing .next/standalone; run pnpm build first");

for (const entry of readdirSync(standalone)) {
  if (entry === "node_modules") continue;
  cpSync(join(standalone, entry), join(serverDir, entry), { recursive: true });
}
cpSync(resolve(root, ".next/static"), join(serverDir, ".next/static"), { recursive: true });
if (existsSync(resolve(root, "public"))) {
  cpSync(resolve(root, "public"), join(serverDir, "public"), { recursive: true });
}
cpSync(resolve(root, "dist"), join(runtime, "dist"), { recursive: true });
cpSync(resolve(root, "db"), join(runtime, "db"), { recursive: true });

mkdirSync(join(runtime, "bin"), { recursive: true });
if (!ffmpegPath) throw new Error("ffmpeg-static did not resolve a binary");
copyFileSync(ffmpegPath, join(runtime, "bin/ffmpeg.exe"));
const ffprobePath = ffprobeStatic.path;
if (!ffprobePath) throw new Error("ffprobe-static did not resolve a binary");
copyFileSync(ffprobePath, join(runtime, "bin/ffprobe.exe"));

// Turn the pnpm virtual store into a flat, self-contained node_modules tree.
// electron-builder dereferences symlinks when copying extraResources; a flat tree avoids
// pnpm's nested symlinks disappearing from the installed application.
function versionParts(version) {
  return String(version).split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
}
function compareVersions(a, b) {
  const pa = versionParts(a);
  const pb = versionParts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const delta = (pb[i] || 0) - (pa[i] || 0);
    if (delta !== 0) return delta;
  }
  return 0;
}
function copyPackage(src, dest) {
  mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src)) {
    if (entry === "node_modules") continue;
    const source = join(src, entry);
    const target = join(dest, entry);
    const stat = lstatSync(source);
    if (stat.isDirectory()) {
      copyPackage(source, target);
    } else if (stat.isSymbolicLink()) {
      const real = realpathSync(source);
      if (statSync(real).isDirectory()) copyPackage(real, target);
      else copyFileSync(real, target);
    } else {
      copyFileSync(source, target);
    }
  }
}

const packages = new Map();
if (!existsSync(standaloneModules)) throw new Error("Missing standalone node_modules");
const store = join(standaloneModules, ".pnpm");
for (const entry of existsSync(store) ? readdirSync(store) : []) {
  const modules = join(store, entry, "node_modules");
  if (!existsSync(modules)) continue;
  for (const child of readdirSync(modules)) {
    const candidates = child.startsWith("@")
      ? readdirSync(join(modules, child)).map((name) => join(modules, child, name))
      : [join(modules, child)];
    for (const candidate of candidates) {
      const manifest = join(candidate, "package.json");
      if (!existsSync(manifest)) continue;
      try {
        const pkg = JSON.parse(readFileSync(manifest, "utf8"));
        if (!pkg.name || !pkg.version) continue;
        const current = packages.get(pkg.name);
        if (!current || compareVersions(pkg.version, current.version) < 0) {
          packages.set(pkg.name, { dir: candidate, version: pkg.version });
        }
      } catch {}
    }
  }
}
const flatModules = join(serverDir, "node_modules");
mkdirSync(flatModules, { recursive: true });
for (const [name, pkg] of packages) {
  copyPackage(pkg.dir, join(flatModules, name));
}

// Next.js standalone tracing can drop the libvips DLLs from sharp's platform package.
// Copy the complete workspace sharp install (including @img/sharp-win32-x64/lib/*.dll)
// so the externalized worker can load sharp in the installed desktop runtime.
const sharpPackageDir = resolvePath(dirname(require.resolve("sharp")), "..");
const sharpPlatformDir = join(sharpPackageDir, "..", "@img", "sharp-win32-x64");
const sharpOverrides = [
  ["sharp", sharpPackageDir],
  ["@img/sharp-win32-x64", sharpPlatformDir]
];
for (const [name, source] of sharpOverrides) {
  if (!existsSync(source)) throw new Error(`Missing workspace sharp dependency: ${name}`);
  const target = join(flatModules, name);
  rmSync(target, { recursive: true, force: true });
  copyPackage(source, target);
}
for (const required of ["next", "@swc/helpers", "pg-types", "@img/sharp-win32-x64"]) {
  if (!existsSync(join(flatModules, required))) {
    throw new Error(`Desktop runtime is missing required module: ${required}`);
  }
}

// Bundle the PostgreSQL client into the desktop main process so app.asar needs no node_modules.
await esbuild({
  entryPoints: [resolve(root, "desktop/postgres-manager.cjs")],
  outfile: join(runtime, "postgres-manager.bundle.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["pg-native", "electron"],
  logLevel: "silent"
});

const pgEntry = require.resolve("@embedded-postgres/windows-x64");
const pgRoot = resolvePath(dirname(pgEntry), "..");
cpSync(resolvePath(pgRoot, "native"), join(runtime, "postgres"), { recursive: true });
writeFileSync(
  join(runtime, "runtime.json"),
  JSON.stringify({ builtAt: new Date().toISOString(), platform: process.platform, arch: process.arch }, null, 2)
);
console.log(`Desktop runtime prepared at ${runtime} (${packages.size} flat server packages)`);
