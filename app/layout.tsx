import type { Metadata, Viewport } from "next";
import { Toaster } from "sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "NovaFlow Studio", template: "%s · NovaFlow Studio" },
  description: "轻量、可自托管的节点式 AI 视频生成工作台",
  applicationName: "NovaFlow Studio",
  robots: { index: false, follow: false },
  icons: { icon: "/favicon.svg" }
};

export const viewport: Viewport = {
  themeColor: "#090a0c",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body>
        {children}
        <Toaster
          theme="dark"
          position="bottom-right"
          toastOptions={{
            style: {
              background: "#15181e",
              border: "1px solid rgba(255,255,255,.1)",
              color: "#f2f3ef"
            }
          }}
        />
      </body>
    </html>
  );
}


