import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync
} from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, resolve as resolvePath, sep } from "node:path";

const args = process.argv.slice(2);
let expectedArch = null;
let runtimeArg = null;
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === "--expected-arch") {
    expectedArch = args[i + 1] || null;
    i += 1;
  } else if (arg.startsWith("--expected-arch=")) {
    expectedArch = arg.slice("--expected-arch=".length);
  } else if (arg.startsWith("--")) {
    throw new Error(`Unknown argument: ${arg}`);
  } else if (!runtimeArg) {
    runtimeArg = arg;
  } else {
    throw new Error(`Unexpected positional argument: ${arg}`);
  }
}
if (expectedArch && expectedArch !== "x64" && expectedArch !== "arm64") {
  throw new Error(`Unsupported --expected-arch value: ${expectedArch}`);
}

let runtime = resolvePath(runtimeArg || join(process.cwd(), "desktop/runtime"));
const platform = process.platform;
const arch = expectedArch || process.arch;
const isWindows = platform === "win32";
const executableSuffix = isWindows ? ".exe" : "";
const serverDir = join(runtime, "server");
const flatModules = join(serverDir, "node_modules");
const binDir = join(runtime, "bin");
const postgresBinDir = join(runtime, "postgres", "bin");
const sharpPlatformPackage = `@img/sharp-${platform}-${arch}`;
const sharpLibvipsPackage = platform === "darwin" ? `@img/sharp-libvips-${platform}-${arch}` : null;

const secrets = [];
function redact(value) {
  let output = String(value ?? "");
  for (const secret of secrets) {
    if (secret) output = output.split(secret).join("[redacted]");
  }
  return output;
}
function fail(message) {
  throw new Error(message);
}
function isInside(root, target) {
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}
function assertFile(file, label) {
  if (!existsSync(file)) fail(`Missing ${label}: ${file}`);
  const stat = lstatSync(file);
  if (!stat.isFile()) fail(`${label} must be a file: ${file}`);
}
function assertRealDir(dir, label) {
  if (!existsSync(dir)) fail(`Missing ${label}: ${dir}`);
  const stat = lstatSync(dir);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    fail(`${label} must be a materialized directory: ${dir}`);
  }
}
function runSync(file, args, options = {}) {
  const result = spawnSync(file, args, {
    encoding: "utf8",
    timeout: 60000,
    maxBuffer: 10 * 1024 * 1024,
    windowsHide: true,
    ...options
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    fail(
      `Command failed (${result.status}): ${file} ${args.join(" ")}\n` +
        `${redact(result.stdout)}\n${redact(result.stderr)}`
    );
  }
  return result.stdout || "";
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function freePort(start) {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.unref();
    probe.on("error", () => freePort(start + 1).then(resolve, reject));
    probe.listen(start, "127.0.0.1", () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}
function collectOutput(child, prefix, onLine) {
  let buffer = "";
  const handle = (chunk) => {
    buffer += String(chunk);
    if (onLine) onLine(String(chunk));
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed) console.log(`[smoke][${prefix}] ${redact(trimmed)}`);
    }
  };
  child.stdout?.on("data", handle);
  child.stderr?.on("data", handle);
  return buffer;
}
async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    child.kill();
  } catch {}
  const exited = await Promise.race([
    new Promise((resolve) => child.once("exit", () => resolve(true))),
    sleep(5000).then(() => false)
  ]);
  if (!exited) {
    try {
      child.kill("SIGKILL");
    } catch {}
    await sleep(250);
  }
}

function verifyRuntimeTree(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const label = relative(runtime, full) || entry.name;
    if (entry.name === ".env" || entry.name.startsWith(".env.")) {
      fail(`Runtime contains an environment file: ${label}`);
    }
    if (entry.isSymbolicLink()) {
      let real;
      try {
        real = realpathSync(full);
      } catch {
        fail(`Runtime contains a dangling symlink: ${label}`);
        return;
      }
      if (!isInside(runtime, real)) {
        fail(`Runtime symlink escapes the runtime: ${label} -> ${real}`);
      }
    }
    if (entry.isDirectory()) verifyRuntimeTree(full);
  }
}

function verifyMachOArchitecture() {
  if (platform !== "darwin" || !expectedArch) return;
  const wanted = expectedArch === "x64" ? "x86_64" : "arm64";
  const binaries = [
    join(binDir, `ffmpeg${executableSuffix}`),
    join(binDir, `ffprobe${executableSuffix}`),
    join(postgresBinDir, `initdb${executableSuffix}`),
    join(postgresBinDir, `postgres${executableSuffix}`),
    join(postgresBinDir, `pg_ctl${executableSuffix}`),
    join(flatModules, sharpPlatformPackage, "lib", `sharp-darwin-${arch}.node`)
  ];
  if (sharpLibvipsPackage) {
    const libvipsLibDir = join(flatModules, sharpLibvipsPackage, "lib");
    if (existsSync(libvipsLibDir)) {
      for (const entry of readdirSync(libvipsLibDir)) {
        if (entry.endsWith(".dylib")) binaries.push(join(libvipsLibDir, entry));
      }
    }
  }
  for (const binary of binaries) {
    if (!existsSync(binary)) continue;
    const lipo = spawnSync("lipo", ["-archs", binary], { encoding: "utf8" });
    let archs = "";
    if (lipo.status === 0) {
      archs = (lipo.stdout || "").trim();
    } else {
      const fileResult = spawnSync("file", ["-b", binary], { encoding: "utf8" });
      archs = (fileResult.stdout || "").trim();
    }
    if (!archs.includes(wanted)) {
      fail(`Binary architecture mismatch: ${relative(runtime, binary)} (${archs || "unknown"}) expected ${wanted}`);
    }
  }
  console.log(`[smoke] Mach-O architecture verified: ${wanted}`);
}

async function waitForHealth(baseUrl, getExit, getLogs, timeoutMs = 90000) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    const exit = getExit();
    if (exit) fail(`Web server exited before becoming healthy: ${JSON.stringify(exit)}\n${redact(getLogs())}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(3000) });
      if (response.ok) {
        const body = await response.json();
        if (body?.status === "ok") return;
        lastError = new Error(`Unexpected health payload: ${JSON.stringify(body)}`);
      } else {
        lastError = new Error(`Health endpoint returned HTTP ${response.status}`);
      }
    } catch (error) {
      lastError = error;
    }
    await sleep(500);
  }
  fail(`Web health check timed out: ${lastError?.message || "unknown error"}\n${redact(getLogs())}`);
}

async function main() {
  console.log(`[smoke] runtime: ${runtime}`);
  console.log(`[smoke] host: ${platform}-${process.arch}, expected arch: ${expectedArch || arch}`);
  if (platform !== "win32" && platform !== "darwin") {
    fail(`Unsupported smoke test platform: ${platform}`);
  }
  if (expectedArch && platform !== "darwin" && expectedArch !== process.arch) {
    fail(`Host architecture ${process.arch} does not match --expected-arch ${expectedArch}`);
  }
  assertRealDir(runtime, "runtime directory");
  // Canonicalize before containment checks: symlinked parents such as macOS
  // /var -> /private/var make require.resolve return a different prefix.
  runtime = realpathSync(runtime);
  assertFile(join(runtime, "postgres-manager.bundle.cjs"), "postgres manager bundle");
  assertFile(join(runtime, "dist", "scripts", "migrate.js"), "migration bundle");
  assertFile(join(runtime, "dist", "worker", "index.js"), "worker bundle");
  assertFile(join(serverDir, "server.js"), "Next.js standalone server");
  assertFile(join(serverDir, "package.json"), "server package.json");

  verifyRuntimeTree(runtime);

  const tracedModules = join(serverDir, ".next", "node_modules");
  if (existsSync(tracedModules)) {
    for (const entry of readdirSync(tracedModules, { withFileTypes: true })) {
      const full = join(tracedModules, entry.name);
      if (entry.isSymbolicLink()) fail(`Traced module must be materialized, not a symlink: ${relative(runtime, full)}`);
      if (!entry.isDirectory()) continue;
      if (!existsSync(join(full, "package.json"))) {
        fail(`Traced module is missing package.json: ${relative(runtime, full)}`);
      }
    }
    console.log(`[smoke] traced modules ok (${readdirSync(tracedModules).join(", ") || "none"})`);
  } else {
    console.log("[smoke] no traced .next/node_modules directory");
  }

  for (const name of ["ffmpeg", "ffprobe"]) {
    const binary = join(binDir, `${name}${executableSuffix}`);
    assertFile(binary, name);
    const output = runSync(binary, ["-version"]);
    if (!output.includes(name)) fail(`${name} -version did not report ${name}`);
  }
  console.log("[smoke] ffmpeg/ffprobe ok");

  for (const name of ["initdb", "postgres", "pg_ctl"]) {
    const binary = join(postgresBinDir, `${name}${executableSuffix}`);
    assertFile(binary, name);
    const output = runSync(binary, ["--version"]);
    if (!output.trim()) fail(`${name} --version produced no output`);
  }
  console.log("[smoke] embedded PostgreSQL binaries ok");

  const sharpDir = join(flatModules, "sharp");
  assertRealDir(sharpDir, "sharp module");
  assertFile(join(sharpDir, "package.json"), "sharp package.json");
  const sharpPlatformDir = join(flatModules, sharpPlatformPackage);
  assertRealDir(sharpPlatformDir, sharpPlatformPackage);
  assertFile(join(sharpPlatformDir, "package.json"), `${sharpPlatformPackage} package.json`);
  if (isWindows) {
    assertFile(join(sharpPlatformDir, "lib", `sharp-win32-x64.node`), "sharp native module");
  } else {
    assertFile(join(sharpPlatformDir, "lib", `sharp-darwin-${arch}.node`), "sharp native module");
    assertRealDir(join(flatModules, sharpLibvipsPackage), sharpLibvipsPackage);
    assertFile(join(flatModules, sharpLibvipsPackage, "package.json"), `${sharpLibvipsPackage} package.json`);
  }
  for (const required of ["next", "@swc/helpers", "pg-types", "pg"]) {
    assertRealDir(join(flatModules, required), required);
  }
  console.log("[smoke] runtime node_modules ok");

  verifyMachOArchitecture();

  const serverRequire = createRequire(join(serverDir, "package.json"));
  const resolvedSharpPlatform = serverRequire.resolve(`${sharpPlatformPackage}/package`);
  if (!isInside(runtime, dirname(resolvedSharpPlatform))) {
    fail(`sharp platform package resolved outside runtime: ${resolvedSharpPlatform}`);
  }
  const sharp = serverRequire("sharp");
  const sourcePng = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 198, g: 255, b: 74 } }
  })
    .resize(8, 8)
    .png()
    .toBuffer();
  const metadata = await sharp(sourcePng).metadata();
  if (metadata.width !== 8 || metadata.height !== 8) {
    fail(`sharp transform produced unexpected dimensions: ${metadata.width}x${metadata.height}`);
  }
  console.log("[smoke] sharp transform ok");

  const manager = createRequire(import.meta.url)(join(runtime, "postgres-manager.bundle.cjs"));
  const userData = mkdtempSync(join(tmpdir(), "novaflow-desktop-smoke-"));
  const config = {
    authSecret: randomBytes(32).toString("base64"),
    encryptionKey: randomBytes(32).toString("base64"),
    databasePassword: randomBytes(24).toString("base64url"),
    createdAt: new Date().toISOString()
  };
  secrets.push(config.databasePassword, config.authSecret, config.encryptionKey);

  let failure = null;
  const pgLog = (message, extra) => console.log(`[smoke][pg] ${message}${extra ? ` ${extra}` : ""}`);
  try {
    const db = await manager.startDatabase({ runtimeRoot: runtime, userData, config, log: pgLog });
    secrets.push(db.url, encodeURIComponent(config.databasePassword));

    const pg = serverRequire("pg");
    const client = new pg.Client({ connectionString: db.url });
    await client.connect();
    try {
      const result = await client.query("SELECT 1 AS ok");
      if (Number(result.rows[0]?.ok) !== 1) fail("PostgreSQL SELECT 1 returned an unexpected result");
    } finally {
      await client.end();
    }
    console.log("[smoke] postgres query ok");

    const dataRoot = join(userData, "media");
    mkdirSync(dataRoot, { recursive: true });
    const webPort = await freePort(3210);
    const appUrl = `http://127.0.0.1:${webPort}`;
    const commonEnv = {
      ...process.env,
      NODE_ENV: "production",
      NOVAFLOW_DESKTOP: "true",
      DATABASE_URL: db.url,
      AUTH_SECRET: config.authSecret,
      APP_ENCRYPTION_KEY: config.encryptionKey,
      ADMIN_EMAIL: "desktop@novaflow.local",
      ADMIN_USERNAME: "desktop",
      ADMIN_NAME: "Desktop Workspace",
      ADMIN_PASSWORD: "desktop-local-user",
      PUBLIC_APP_URL: appUrl,
      STORAGE_DIR: dataRoot,
      WORKER_CONCURRENCY: "2",
      MAX_DOWNLOAD_MB: "500",
      MAX_UPLOAD_MB: "64",
      ALLOW_PRIVATE_EGRESS: "false",
      FFMPEG_PATH: join(binDir, `ffmpeg${executableSuffix}`),
      FFPROBE_PATH: join(binDir, `ffprobe${executableSuffix}`),
      NEXT_TELEMETRY_DISABLED: "1",
      PATH: [binDir, process.env.PATH].filter(Boolean).join(delimiter),
      NODE_PATH: [flatModules, join(runtime, "node_modules")].join(delimiter)
    };

    runSync(process.execPath, [join(runtime, "dist", "scripts", "migrate.js")], {
      cwd: runtime,
      env: commonEnv,
      stdio: ["ignore", "pipe", "pipe"]
    });
    console.log("[smoke] database migrations ok");

    let serverLogs = "";
    let serverExit = null;
    const server = spawn(process.execPath, [join(serverDir, "server.js")], {
      cwd: serverDir,
      env: { ...commonEnv, PORT: String(webPort), HOSTNAME: "127.0.0.1" },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true
    });
    server.on("exit", (code, signal) => {
      serverExit = { code, signal };
    });
    collectOutput(server, "web", (chunk) => {
      serverLogs += chunk;
    });
    try {
      await waitForHealth(appUrl, () => serverExit, () => serverLogs);
      console.log(`[smoke] web health ok (${appUrl})`);
    } finally {
      await stopChild(server);
    }

    let workerLogs = "";
    let workerBooted = false;
    let workerExit = null;
    const worker = spawn(process.execPath, [join(runtime, "dist", "worker", "index.js")], {
      cwd: runtime,
      env: commonEnv,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true
    });
    worker.on("exit", (code, signal) => {
      workerExit = { code, signal };
    });
    collectOutput(worker, "worker", (chunk) => {
      workerLogs += chunk;
      if (workerLogs.includes("worker booting")) workerBooted = true;
    });
    try {
      const started = Date.now();
      while (!workerBooted && !workerExit && Date.now() - started < 30000) {
        await sleep(250);
      }
      if (workerExit) {
        fail(`Worker exited during startup: ${JSON.stringify(workerExit)}\n${redact(workerLogs)}`);
      }
      if (!workerBooted) {
        fail(`Worker did not report startup within 30s\n${redact(workerLogs)}`);
      }
      await sleep(500);
      if (workerExit) {
        fail(`Worker exited right after startup: ${JSON.stringify(workerExit)}\n${redact(workerLogs)}`);
      }
      console.log("[smoke] worker startup ok");
    } finally {
      await stopChild(worker);
    }
  } catch (error) {
    failure = error;
  } finally {
    try {
      await manager.stopDatabase(pgLog);
    } catch (error) {
      if (!failure) failure = error;
    }
    try {
      rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {}
  }

  if (failure) throw failure;
  console.log("[smoke] desktop runtime smoke test passed");
}

main().catch((error) => {
  console.error(`[smoke] FAILED: ${redact(error?.stack || error)}`);
  process.exit(1);
});
