import { app, BrowserWindow, ipcMain } from "electron";
import { autoUpdater, type ProgressInfo, type UpdateInfo } from "electron-updater";

export type UpdateState = {
  status: "idle" | "checking" | "available" | "not-available" | "downloading" | "downloaded" | "error" | "dev" | "unsupported";
  currentVersion?: string;
  version?: string;
  releaseDate?: string;
  releaseNotes?: string;
  percent?: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
  message?: string;
};

type SetupOptions = {
  getWindow: () => BrowserWindow | null;
  log: (message: string, extra?: string) => void;
};

const AUTOMATIC_UPDATES_SUPPORTED = process.platform === "win32";
const UNSUPPORTED_MESSAGE =
  process.platform === "darwin"
    ? "macOS 版本暂不支持应用内自动更新，请从 GitHub Releases 下载最新 DMG。"
    : "当前平台暂不支持应用内自动更新，请从 GitHub Releases 下载最新版本。";

let state: UpdateState = { status: "idle" };
let configured = false;

function notesText(notes: UpdateInfo["releaseNotes"]) {
  if (!notes) return undefined;
  if (typeof notes === "string") return notes;
  return notes.map((item) => `${item.version ? `v${item.version}: ` : ""}${item.note || ""}`).join("\n");
}

export function setupAutoUpdater(options: SetupOptions) {
  if (configured) return;
  configured = true;
  const { getWindow, log } = options;

  const emit = (next: UpdateState) => {
    state = { ...next, currentVersion: app.getVersion() };
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send("updater:status", state);
  };

  const emitUnsupported = () => emit({ status: "unsupported", message: UNSUPPORTED_MESSAGE });

  if (AUTOMATIC_UPDATES_SUPPORTED) {
    autoUpdater.autoDownload = true;
    // Full installer downloads are more reliable than NSIS differential patches:
    // a partial patch can leave the large embedded Next.js runtime half-written.
    autoUpdater.disableDifferentialDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.logger = {
      info: (message: unknown) => log("updater info", String(message)),
      warn: (message: unknown) => log("updater warn", String(message)),
      error: (message: unknown) => log("updater error", String(message)),
      debug: (message: unknown) => log("updater debug", String(message))
    } as unknown as typeof autoUpdater.logger;

    autoUpdater.on("checking-for-update", () => emit({ status: "checking" }));
    autoUpdater.on("update-available", (info: UpdateInfo) =>
      emit({
        status: "available",
        version: info.version,
        releaseDate: info.releaseDate,
        releaseNotes: notesText(info.releaseNotes)
      })
    );
    autoUpdater.on("update-not-available", (info: UpdateInfo) =>
      emit({ status: "not-available", version: info.version, releaseDate: info.releaseDate })
    );
    autoUpdater.on("download-progress", (progress: ProgressInfo) =>
      emit({
        status: "downloading",
        percent: progress.percent,
        transferred: progress.transferred,
        total: progress.total,
        bytesPerSecond: progress.bytesPerSecond
      })
    );
    autoUpdater.on("update-downloaded", (info: UpdateInfo) =>
      emit({
        status: "downloaded",
        version: info.version,
        releaseDate: info.releaseDate,
        releaseNotes: notesText(info.releaseNotes)
      })
    );
    autoUpdater.on("error", (error: Error) => emit({ status: "error", message: error.message }));
  } else if (app.isPackaged) {
    state = {
      status: "unsupported",
      currentVersion: app.getVersion(),
      message: UNSUPPORTED_MESSAGE
    };
  }

  ipcMain.handle("updater:version", () => ({
    version: app.getVersion(),
    packaged: app.isPackaged,
    platform: process.platform
  }));

  ipcMain.handle("updater:state", () => state);

  ipcMain.handle("updater:check", async () => {
    if (!app.isPackaged) {
      emit({ status: "dev" });
      return state;
    }
    if (!AUTOMATIC_UPDATES_SUPPORTED) {
      emitUnsupported();
      return state;
    }
    try {
      emit({ status: "checking" });
      await autoUpdater.checkForUpdates();
    } catch (error) {
      emit({ status: "error", message: error instanceof Error ? error.message : String(error) });
    }
    return state;
  });

  ipcMain.handle("updater:download", async () => {
    if (!app.isPackaged) {
      emit({ status: "dev" });
      return state;
    }
    if (!AUTOMATIC_UPDATES_SUPPORTED) {
      emitUnsupported();
      return state;
    }
    try {
      await autoUpdater.downloadUpdate();
    } catch (error) {
      emit({ status: "error", message: error instanceof Error ? error.message : String(error) });
    }
    return state;
  });

  ipcMain.handle("updater:install", () => {
    if (!app.isPackaged || !AUTOMATIC_UPDATES_SUPPORTED) return false;
    setImmediate(() => autoUpdater.quitAndInstall(false, true));
    return true;
  });

  if (AUTOMATIC_UPDATES_SUPPORTED && app.isPackaged) {
    setTimeout(() => {
      void autoUpdater.checkForUpdates().catch((error) => {
        emit({ status: "error", message: error instanceof Error ? error.message : String(error) });
      });
    }, 12_000).unref?.();
  }
}