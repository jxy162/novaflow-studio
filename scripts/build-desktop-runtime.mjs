import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve as resolvePath, sep } from "node:path";
import { build as esbuild } from "esbuild";
import ffmpegPath from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";

const root = process.cwd();
const require = createRequire(import.meta.url);
const platform = process.platform;
const arch = process.arch;
const isWindows = platform === "win32";
const isMac = platform === "darwin";
const executableSuffix = isWindows ? ".exe" : "";

if (!isWindows && !isMac) {
  throw new Error(`Unsupported desktop runtime platform: ${platform}-${arch}; only Windows x64 and macOS x64/arm64 are supported`);
}
if (isWindows && arch !== "x64") {
  throw new Error(`Windows desktop runtime currently supports x64 only (found ${arch})`);
}
if (isMac && arch !== "x64" && arch !== "arm64") {
  throw new Error(`macOS desktop runtime supports x64 and arm64 only (found ${arch})`);
}

const runtime = resolvePath(root, "desktop/runtime");
const standalone = resolvePath(root, ".next/standalone");
const standaloneModules = join(standalone, "node_modules");
const serverDir = join(runtime, "server");
const flatModules = join(serverDir, "node_modules");
const postgresPackage = isWindows ? "@embedded-postgres/windows-x64" : `@embedded-postgres/${platform}-${arch}`;
const sharpPlatformPackage = `@img/sharp-${platform}-${arch}`;
const sharpLibvipsPackage = isMac ? `@img/sharp-libvips-${platform}-${arch}` : null;

function isEnvFileName(name) {
  return name === ".env" || name.startsWith(".env.");
}

function removeEnvFiles(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      removeEnvFiles(full);
    } else if (isEnvFileName(entry.name)) {
      rmSync(full, { force: true });
    }
  }
}

function copyExecutable(source, target) {
  copyFileSync(source, target);
  if (!isWindows) chmodSync(target, 0o755);
}

// Recursively copy a tree while materializing every symbolic link. pnpm stores
// dependencies as symlinks into .pnpm, and Next.js traces aliases into
// .next/node_modules as symlinks; leaving those in the packaged runtime breaks
// them once the app is installed on another machine.
function copyTreeDeref(source, target) {
  const stat = lstatSync(source);
  if (stat.isSymbolicLink()) {
    copyTreeDeref(realpathSync(source), target);
    return;
  }
  if (stat.isDirectory()) {
    mkdirSync(target, { recursive: true });
    for (const entry of readdirSync(source)) {
      if (isEnvFileName(entry)) continue;
      copyTreeDeref(join(source, entry), join(target, entry));
    }
    return;
  }
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
  if (!isWindows) chmodSync(target, stat.mode & 0o777);
}

function verifyRuntimeTree(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (isEnvFileName(entry.name)) {
      throw new Error(`Desktop runtime contains an environment file: ${full}`);
    }
    if (entry.isSymbolicLink()) {
      const real = realpathSync(full);
      const runtimeRoot = resolvePath(runtime);
      if (real !== runtimeRoot && !real.startsWith(`${runtimeRoot}${sep}`)) {
        throw new Error(`Desktop runtime symlink points outside the runtime: ${full} -> ${real}`);
      }
      continue;
    }
    if (entry.isDirectory()) verifyRuntimeTree(full);
  }
}

rmSync(runtime, { recursive: true, force: true });
mkdirSync(runtime, { recursive: true });
if (!existsSync(standalone)) throw new Error("Missing .next/standalone; run pnpm build first");

for (const entry of readdirSync(standalone)) {
  if (entry === "node_modules" || isEnvFileName(entry)) continue;
  copyTreeDeref(join(standalone, entry), join(serverDir, entry));
}
copyTreeDeref(resolvePath(root, ".next/static"), join(serverDir, ".next/static"));
if (existsSync(resolvePath(root, "public"))) {
  copyTreeDeref(resolvePath(root, "public"), join(serverDir, "public"));
}
copyTreeDeref(resolvePath(root, "dist"), join(runtime, "dist"));
copyTreeDeref(resolvePath(root, "db"), join(runtime, "db"));

mkdirSync(join(runtime, "bin"), { recursive: true });
if (!ffmpegPath) throw new Error("ffmpeg-static did not resolve a binary");
copyExecutable(ffmpegPath, join(runtime, "bin", `ffmpeg${executableSuffix}`));
let ffprobePath = null;
if (isMac) {
  // ffprobe-static@3.1.0 ships an x86_64 binary under its darwin/arm64 directory.
  // Use the architecture-specific @ffprobe-installer packages on macOS so arm64
  // builds contain a real arm64 ffprobe; keep ffprobe-static untouched on Windows.
  const ffprobePackage = `@ffprobe-installer/darwin-${arch}`;
  const ffprobeDir = resolvePath(dirname(require.resolve(`${ffprobePackage}/package.json`)));
  ffprobePath = join(ffprobeDir, "ffprobe");
  if (!existsSync(ffprobePath)) {
    throw new Error(`${ffprobePackage} did not include an ffprobe binary`);
  }
} else {
  ffprobePath = ffprobeStatic.path;
  if (!ffprobePath) throw new Error("ffprobe-static did not resolve a binary");
}
copyExecutable(ffprobePath, join(runtime, "bin", `ffprobe${executableSuffix}`));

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
      const realStat = statSync(real);
      if (realStat.isDirectory()) {
        copyPackage(real, target);
      } else {
        copyFileSync(real, target);
        if (!isWindows) chmodSync(target, realStat.mode & 0o777);
      }
    } else {
      copyFileSync(source, target);
      if (!isWindows) chmodSync(target, stat.mode & 0o777);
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
mkdirSync(flatModules, { recursive: true });
for (const [name, pkg] of packages) {
  copyPackage(pkg.dir, join(flatModules, name));
}

function manifestFor(dir, label) {
  const manifestPath = join(dir, "package.json");
  if (!existsSync(manifestPath)) throw new Error(`Missing package.json for ${label}: ${dir}`);
  return JSON.parse(readFileSync(manifestPath, "utf8"));
}

function tryResolveExportedPackage(packageName, fromDirs) {
  for (const fromDir of fromDirs) {
    const manifest = join(fromDir, "package.json");
    if (!existsSync(manifest)) continue;
    try {
      const resolved = createRequire(manifest).resolve(`${packageName}/package`);
      return dirname(resolved);
    } catch {}
  }
  return null;
}

// Next.js standalone tracing can drop libvips DLLs/dylibs from sharp's platform package.
// Copy the complete workspace sharp install (including the platform binary and macOS
// libvips package) so the externalized worker can load sharp in the installed runtime.
const sharpPackageDir = resolvePath(dirname(require.resolve("sharp")), "..");
const sharpManifest = manifestFor(sharpPackageDir, "sharp");
const sharpPlatformDir = tryResolveExportedPackage(sharpPlatformPackage, [sharpPackageDir]);
if (!sharpPlatformDir) {
  throw new Error(`Missing workspace sharp platform dependency: ${sharpPlatformPackage}. Run pnpm install on the target platform.`);
}
const sharpPlatformManifest = manifestFor(sharpPlatformDir, sharpPlatformPackage);
const expectedSharpVersion = sharpManifest.optionalDependencies?.[sharpPlatformPackage];
if (expectedSharpVersion && sharpPlatformManifest.version !== expectedSharpVersion) {
  throw new Error(
    `Workspace sharp platform version mismatch for ${sharpPlatformPackage}: expected ${expectedSharpVersion}, found ${sharpPlatformManifest.version}`
  );
}

let sharpLibvipsDir = null;
if (sharpLibvipsPackage) {
  sharpLibvipsDir = tryResolveExportedPackage(sharpLibvipsPackage, [sharpPlatformDir, sharpPackageDir]);
  if (!sharpLibvipsDir) {
    throw new Error(`Missing workspace sharp libvips dependency: ${sharpLibvipsPackage}. Run pnpm install on the target platform.`);
  }
  const libvipsManifest = manifestFor(sharpLibvipsDir, sharpLibvipsPackage);
  const expectedLibvipsVersion =
    sharpManifest.optionalDependencies?.[sharpLibvipsPackage] ??
    sharpPlatformManifest.optionalDependencies?.[sharpLibvipsPackage];
  if (expectedLibvipsVersion && libvipsManifest.version !== expectedLibvipsVersion) {
    throw new Error(
      `Workspace sharp libvips version mismatch for ${sharpLibvipsPackage}: expected ${expectedLibvipsVersion}, found ${libvipsManifest.version}`
    );
  }
}

const sharpOverrides = [
  ["sharp", sharpPackageDir],
  [sharpPlatformPackage, sharpPlatformDir]
];
if (sharpLibvipsPackage && sharpLibvipsDir) sharpOverrides.push([sharpLibvipsPackage, sharpLibvipsDir]);
for (const [name, source] of sharpOverrides) {
  if (!existsSync(source)) throw new Error(`Missing workspace sharp dependency: ${name}`);
  const target = join(flatModules, name);
  rmSync(target, { recursive: true, force: true });
  copyPackage(source, target);
}

const requiredModules = ["next", "@swc/helpers", "pg-types", "sharp", sharpPlatformPackage];
if (sharpLibvipsPackage) requiredModules.push(sharpLibvipsPackage);
for (const required of requiredModules) {
  if (!existsSync(join(flatModules, required))) {
    throw new Error(`Desktop runtime is missing required module: ${required}`);
  }
}

// Bundle the PostgreSQL client into the desktop main process so app.asar needs no node_modules.
await esbuild({
  entryPoints: [resolvePath(root, "desktop/postgres-manager.cjs")],
  outfile: join(runtime, "postgres-manager.bundle.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["pg-native", "electron"],
  logLevel: "silent"
});

const pgEntry = require.resolve(postgresPackage);
const pgRoot = resolvePath(dirname(pgEntry), "..");
const pgNativeDir = resolvePath(pgRoot, "native");
if (!existsSync(pgNativeDir)) {
  throw new Error(`Missing embedded PostgreSQL native directory for ${postgresPackage}: ${pgNativeDir}`);
}
copyTreeDeref(pgNativeDir, join(runtime, "postgres"));
for (const name of ["initdb", "postgres", "pg_ctl"]) {
  const binary = join(runtime, "postgres", "bin", `${name}${executableSuffix}`);
  if (!existsSync(binary)) {
    throw new Error(`Embedded PostgreSQL binary is missing: ${binary}`);
  }
  if (!isWindows) chmodSync(binary, 0o755);
}

// Never ship local environment files, even if Next.js copied one into the standalone output.
removeEnvFiles(runtime);
verifyRuntimeTree(runtime);
const tracedModules = join(serverDir, ".next", "node_modules");
if (existsSync(tracedModules)) {
  for (const entry of readdirSync(tracedModules, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) {
      throw new Error(`Desktop runtime traced module was not materialized: ${join(tracedModules, entry.name)}`);
    }
  }
}

writeFileSync(
  join(runtime, "runtime.json"),
  JSON.stringify({ builtAt: new Date().toISOString(), platform, arch }, null, 2)
);
console.log(`Desktop runtime prepared at ${runtime} for ${platform}-${arch} (${packages.size} flat server packages)`);