import type { NextConfig } from "next";
import { join } from "node:path";

const rootExclude = (directory: string) => `${join(process.cwd(), directory).replace(/\\/g, "/")}/**/*`;

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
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
