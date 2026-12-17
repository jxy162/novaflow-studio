import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  NOVAFLOW_DESKTOP: z
    .string()
    .optional()
    .default("false")
    .transform((value) => value === "true"),
  // Only set by desktop/main.cjs when the bundled stdio bridge exists. Used to
  // build the copy-paste stdio client configuration for the local MCP server.
  NOVAFLOW_DESKTOP_EXECUTABLE: z.string().optional(),
  NOVAFLOW_DESKTOP_MCP_STDIO: z.string().optional(),
  FFMPEG_PATH: z.string().optional(),
  FFPROBE_PATH: z.string().optional(),
  DATABASE_URL: z.string().min(1),
  AUTH_SECRET: z.string().min(32),
  APP_ENCRYPTION_KEY: z.string().min(1),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_USERNAME: z.string().min(3).max(32).optional(),
  ADMIN_PASSWORD: z.string().optional(),
  ALLOW_REGISTRATION: z
    .string()
    .optional()
    .default("true")
    .transform((value) => value === "true"),
  DEFAULT_TOKEN_LIMIT: z.coerce.number().int().min(0).default(0),
  PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  STORAGE_DIR: z.string().default("./data"),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  MAX_DOWNLOAD_MB: z.coerce.number().int().min(1).max(4096).default(500),
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(512).default(64),
  ALLOW_PRIVATE_EGRESS: z
    .string()
    .optional()
    .default("false")
    .transform((value) => value === "true")
});

export type AppEnv = z.infer<typeof EnvSchema>;
let cached: AppEnv | undefined;

export function env(): AppEnv {
  if (!cached) {
    const parsed = EnvSchema.safeParse(process.env);
    if (!parsed.success) {
      console.error(parsed.error.flatten().fieldErrors);
      throw new Error("Invalid environment configuration");
    }
    cached = parsed.data;
  }
  return cached;
}
