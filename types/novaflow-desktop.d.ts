export {};

export type NovaFlowDirectoryPickOptions = {
  title?: string;
  buttonLabel?: string;
  defaultPath?: string;
};

export type NovaFlowDirectoryPickResult = {
  canceled: boolean;
  path: string | null;
  error?: string;
};

export type NovaFlowDesktopBridge = {
  isDesktop: boolean;
  chooseDirectory: (options?: NovaFlowDirectoryPickOptions) => Promise<NovaFlowDirectoryPickResult>;
};

declare global {
  interface Window {
    novaflowDesktop?: NovaFlowDesktopBridge;
  }
}
