const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const net = require("node:net");
const path = require("node:path");
const postgresManager = app.isPackaged
  ? require(path.join(process.resourcesPath, "runtime", "postgres-manager.bundle.cjs"))
  : require("./postgres-manager.cjs");
let updaterModule = null;
try {
  updaterModule = require("./updater.bundle.cjs");
} catch (error) {
  console.warn("Updater bundle is unavailable. Run pnpm desktop:updater or pnpm desktop:prepare.");
}

const APP_NAME = "NovaFlow Studio";
app.setName(APP_NAME);
app.setAppUserModelId("studio.novaflow.desktop");
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.exit(0);

let mainWindow = null;
let serverProcess = null;
let workerProcess = null;
let quitting = false;
let logStream = null;
let logFilePath = null;
const childProcesses = new Set();
const executableSuffix = process.platform === "win32" ? ".exe" : "";

function runtimeRoot() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "runtime")
    : path.join(__dirname, "runtime");
}

function log(message, extra = "") {
  const line = `[${new Date().toISOString()}] ${message}${extra ? ` ${extra}` : ""}\n`;
  try {
    if (!logFilePath) {
      const dir = path.join(app.getPath("userData"), "logs");
      fs.mkdirSync(dir, { recursive: true });
      logFilePath = path.join(dir, "desktop.log");
    }
    fs.appendFileSync(logFilePath, line);
  } catch {}
  console.log(line.trim());
}

process.on("uncaughtException", (error) => {
  log("uncaught exception", String(error?.stack || error));
  dialog.showErrorBox(`${APP_NAME} 未捕获错误`, String(error?.message || error));
});
process.on("unhandledRejection", (error) => {
  log("unhandled rejection", String(error?.stack || error));
  dialog.showErrorBox(`${APP_NAME} 启动失败`, String(error?.message || error));
});

async function ensureConfig() {
  const file = path.join(app.getPath("userData"), "desktop-config.json");
  if (fs.existsSync(file)) return JSON.parse(await fsp.readFile(file, "utf8"));
  const config = {
    authSecret: randomBytes(32).toString("base64"),
    encryptionKey: randomBytes(32).toString("base64"),
    databasePassword: randomBytes(24).toString("base64url"),
    createdAt: new Date().toISOString()
  };
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, JSON.stringify(config, null, 2), { mode: 0o600 });
  return config;
}

function freePort(start) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", () => freePort(start + 1).then(resolve, reject));
    server.listen(start, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function nodeEnv(extra) {
  const bin = path.join(runtimeRoot(), "bin");
  return {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    PATH: [bin, process.env.PATH].filter(Boolean).join(path.delimiter),
    NODE_PATH: [path.join(runtimeRoot(), "server", "node_modules"), path.join(runtimeRoot(), "node_modules")].join(path.delimiter),
    ...extra
  };
}

function attachChild(name, child, env) {
  childProcesses.add(child);
  const write = (stream) => {
    if (!stream) return;
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        if (line.trim()) log(`${name}: ${line}`);
      }
    });
  };
  write(child.stdout);
  write(child.stderr);
  child.on("exit", (code, signal) => {
    childProcesses.delete(child);
    log(`${name} exited`, JSON.stringify({ code, signal }));
    if (!quitting && name !== "migrate" && code !== 0) {
      dialog.showErrorBox(`${APP_NAME} 服务异常`, `${name} 已退出。请查看日志：${path.join(app.getPath("userData"), "desktop.log")}`);
    }
  });
  return child;
}

function runScript(name, script, env, cwd) {
  return attachChild(name, spawn(process.execPath, [script], {
    cwd,
    env: nodeEnv(env),
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"]
  }), env);
}

function waitForExit(child, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("启动迁移超时")), timeoutMs);
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`迁移脚本退出，代码 ${code}`));
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function waitForHealth(url, timeoutMs = 90000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(2500) });
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  throw new Error("本地 Web 服务启动超时");
}

function updateInstallerLockPath() {
  const root = process.env.LOCALAPPDATA || path.dirname(app.getPath("userData"));
  return path.join(root, "novaflow-studio-updater", "installing.lock");
}

async function waitForUpdateInstaller() {
  if (process.platform !== "win32" || !app.isPackaged) return;
  const lock = updateInstallerLockPath();
  if (!fs.existsSync(lock)) return;
  log("update installer is still running; waiting", lock);
  const started = Date.now();
  while (fs.existsSync(lock)) {
    if (Date.now() - started > 10 * 60_000) {
      log("stale update installer lock removed", lock);
      await fsp.rm(lock, { force: true }).catch(() => undefined);
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  log("update installer finished");
}

async function startServices() {
  await waitForUpdateInstaller();
  const config = await ensureConfig();
  const dataRoot = path.join(app.getPath("userData"), "media");
  await fsp.mkdir(dataRoot, { recursive: true });
  log("NovaFlow desktop booting");
  const db = await postgresManager.startDatabase({
    runtimeRoot: runtimeRoot(),
    userData: app.getPath("userData"),
    config,
    log
  });
  const webPort = await freePort(3210);
  const appUrl = `http://127.0.0.1:${webPort}`;
  const runtime = runtimeRoot();
  // The stdio bridge is produced by scripts/build-desktop-mcp.mjs after the
  // runtime bundle. Only advertise it to Next when the file really exists, so
  // dev runs without a prepared runtime simply omit the stdio connection
  // config instead of pointing clients at a missing script.
  const mcpStdioScript = path.join(runtime, "mcp", "stdio.cjs");
  const mcpEnv = fs.existsSync(mcpStdioScript)
    ? {
        NOVAFLOW_DESKTOP_EXECUTABLE: process.execPath,
        NOVAFLOW_DESKTOP_MCP_STDIO: mcpStdioScript
      }
    : {};
  if (!fs.existsSync(mcpStdioScript)) {
    log("MCP stdio bridge missing; run pnpm desktop:mcp", mcpStdioScript);
  }
  const commonEnv = {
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
    FFMPEG_PATH: path.join(runtime, "bin", `ffmpeg${executableSuffix}`),
    FFPROBE_PATH: path.join(runtime, "bin", `ffprobe${executableSuffix}`),
    NEXT_TELEMETRY_DISABLED: "1",
    ...mcpEnv
  };

  const migration = runScript("migrate", path.join(runtime, "dist/scripts/migrate.js"), commonEnv, runtime);
  await waitForExit(migration);
  runScript("worker", path.join(runtime, "dist/worker/index.js"), commonEnv, runtime);
  serverProcess = runScript("web", path.join(runtime, "server/server.js"), {
    ...commonEnv,
    PORT: String(webPort),
    HOSTNAME: "127.0.0.1"
  }, path.join(runtime, "server"));
  await waitForHealth(appUrl);
  log("NovaFlow desktop ready", appUrl);
  return appUrl;
}

function brandMarkSvg() {
  const candidates = app.isPackaged
    ? [
        path.join(process.resourcesPath, "icon.svg"),
        path.join(app.getAppPath(), "public", "brand-mark.svg")
      ]
    : [
        path.join(__dirname, "..", "build", "icon.svg"),
        path.join(__dirname, "..", "public", "brand-mark.svg")
      ];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) return fs.readFileSync(file, "utf8").replace(/^<\?xml[^>]*>\s*/i, "");
    } catch {}
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#c6ff4a"/><path d="M18 15h12l-7 34H11L18 15Z" fill="#111507"/><path d="M37 24h10l-5 25H32l5-25Z" fill="#111507" fill-opacity=".62"/></svg>';
}

function loadingPage() {
  const mark = brandMarkSvg();
  return `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{height:100%;margin:0;background:#090a0c;color:#f2f3ef;font-family:Segoe UI,sans-serif;display:grid;place-items:center}
    .wrap{text-align:center}.logo{width:64px;height:64px;margin:0 auto 22px;filter:drop-shadow(0 0 26px rgba(198,255,74,.22))}.logo svg{display:block;width:64px;height:64px}
    .bar{width:240px;height:3px;background:#ffffff12;border-radius:99px;overflow:hidden;margin:22px auto 0}.bar i{display:block;width:45%;height:100%;background:#c6ff4a;border-radius:99px;animation:x 1.2s ease-in-out infinite}
    h1{font-size:20px;font-weight:600;margin:0 0 8px}p{color:#858c98;font-size:13px;margin:0}@keyframes x{0%{transform:translateX(-100%)}100%{transform:translateX(320%)}}
  </style></head><body><div class="wrap"><div class="logo">${mark}</div><h1>NovaFlow Studio</h1><p>正在启动本地数据库与生成服务…</p><div class="bar"><i></i></div></div></body></html>`)}`;
}

function appIconPath() {
  const iconName = process.platform === "darwin" ? "icon.png" : "icon.ico";
  return app.isPackaged
    ? path.join(process.resourcesPath, iconName)
    : path.join(__dirname, "..", "build", iconName);
}

ipcMain.handle("desktop:choose-directory", async (event, options = {}) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return { canceled: true, path: null };
  const title = typeof options?.title === "string" && options.title.trim() ? options.title.trim().slice(0, 120) : "选择文件夹";
  const buttonLabel =
    typeof options?.buttonLabel === "string" && options.buttonLabel.trim() ? options.buttonLabel.trim().slice(0, 60) : "选择文件夹";
  const dialogOptions = {
    title,
    buttonLabel,
    properties: ["openDirectory", "createDirectory"],
    defaultPath:
      typeof options?.defaultPath === "string" && options.defaultPath.trim() && path.isAbsolute(options.defaultPath.trim())
        ? options.defaultPath.trim()
        : app.getPath("documents")
  };
  try {
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, dialogOptions) : await dialog.showOpenDialog(dialogOptions);
    return { canceled: result.canceled, path: result.canceled ? null : result.filePaths[0] || null };
  } catch (error) {
    log("choose directory failed", String(error));
    return { canceled: true, path: null, error: String(error?.message || error) };
  }
});

async function createWindow() {
  mainWindow = new BrowserWindow({
    icon: appIconPath(),
    width: 1480,
    height: 960,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: "#090a0c",
    title: APP_NAME,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.cjs"),
      devTools: !app.isPackaged
    }
  });
  if (process.platform !== "darwin") mainWindow.setIcon(appIconPath());
  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http://127.0.0.1") || url.startsWith("http://localhost")) return { action: "allow" };
    void shell.openExternal(url);
    return { action: "deny" };
  });
  await mainWindow.loadURL(loadingPage());
  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
    mainWindow.focus();
  });
  try {
    const appUrl = await startServices();
    await mainWindow.loadURL(appUrl);
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  } catch (error) {
    log("startup failed", String(error?.stack || error));
    await dialog.showMessageBox(mainWindow, {
      type: "error",
      title: `${APP_NAME} 启动失败`,
      message: "本地服务启动失败",
      detail: `${error?.message || error}\n\n日志：${path.join(app.getPath("userData"), "desktop.log")}`
    });
    app.quit();
  }
}

async function shutdown() {
  if (quitting) return;
  quitting = true;
  log("shutting down");
  for (const child of childProcesses) {
    try { child.kill(); } catch {}
  }
  try { await postgresManager.stopDatabase(log); } catch (error) { log("postgres stop error", String(error)); }
  if (logStream) logStream.end();
}

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  const logsDir = path.join(app.getPath("userData"), "logs");
  await fsp.mkdir(logsDir, { recursive: true });
  logFilePath = path.join(logsDir, "desktop.log");
  updaterModule?.setupAutoUpdater?.({ getWindow: () => mainWindow, log });
  await createWindow();
});

app.on("window-all-closed", () => app.quit());
app.on("before-quit", (event) => {
  if (!quitting) {
    event.preventDefault();
    void shutdown().finally(() => app.exit(0));
  }
});
