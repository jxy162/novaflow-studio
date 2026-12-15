export {};

export type NovaFlowUpdateState = {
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

export type NovaFlowUpdaterBridge = {
  getVersion: () => Promise<{ version: string; packaged: boolean; platform: string }>;
  getState: () => Promise<NovaFlowUpdateState>;
  check: () => Promise<NovaFlowUpdateState>;
  download: () => Promise<NovaFlowUpdateState>;
  install: () => Promise<boolean>;
  onStatus: (callback: (state: NovaFlowUpdateState) => void) => void;
  offStatus: () => void;
};

declare global {
  interface Window {
    novaflowUpdater?: NovaFlowUpdaterBridge;
  }
}