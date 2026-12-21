import type { NextConfig } from "next";
import { join } from "node:path";

const rootExclude = (directory: string) => `${join(process.cwd(), directory).replace(/\\/g, "/")}/**/*`;

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // Tracing finds sharp's native module on Windows, but misses its sibling libvips DLLs.
  outputFileTracingIncludes: process.platform === "win32" ? {
    "/*": [
      "node_modules/.pnpm/@img+sharp-win32-*/node_modules/@img/sharp-win32-*/lib/*.dll",
      "node_modules/@img/sharp-win32-*/lib/*.dll"
    ]
  } : {},
  outputFileTracingExcludes: {
    "*": [
      rootExclude("desktop"),
      rootExclude("release"),
      rootExclude("dist")
    ]
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "2mb"
    }
  }
};

export default nextConfig;
