import { abortableSleep, parseRetryAfterMs, readProviderJson, readProviderResource } from "./http";
import type { GenerationKind } from "./types";

type PollingOptions = {
  kind?: GenerationKind;
  createResponse?: Response;
  timeoutSeconds?: unknown;
  pollIntervalSeconds?: unknown;
  signal?: AbortSignal;
  onProgress?: (message: string) => Promise<void> | void;
};

export function generationTimeoutMs(seconds: unknown) {
  const value = Number(seconds);
  return Number.isFinite(value) && value > 0
    ? Math.min(2_147_483_647, Math.max(1, Math.round(value * 1000)))
    : 1_800_000;
}

/** One deadline per accepted job, including retry delays, response bodies and result lookup. */
export function createGenerationPoller(options: PollingOptions) {
  const video = options.kind !== "image";
  const timeout = generationTimeoutMs(options.timeoutSeconds);
  const deadline = AbortSignal.timeout(timeout);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  const interval = Math.max(1, Number(options.pollIntervalSeconds) || 3) * 1000;
  let retryAfter = parseRetryAfterMs(options.createResponse?.headers.get("retry-after") ?? null);
  let previousStatus: string | undefined;
  let unchangedSince = Date.now();

  async function withinDeadline<T>(operation: () => Promise<T>) {
    try {
      signal.throwIfAborted();
      const value = await operation();
      signal.throwIfAborted();
      return value;
    } catch (error) {
      options.signal?.throwIfAborted();
      if (deadline.aborted) {
        throw new Error(`生成任务已提交，等待结果超过 ${timeout / 1000} 秒。请先在服务商处确认任务状态，避免重复计费。`);
      }
      throw error;
    }
  }

  return {
    wait(status: string) {
      if (previousStatus !== status) {
        previousStatus = status;
        unchangedSince = Date.now();
      }
      const elapsed = Date.now() - unchangedSince;
      const factor = !video ? 1 : elapsed >= 90_000 ? 4 : elapsed >= 30_000 ? 2 : 1;
      const delay = Math.max(interval, Math.min(12_000, interval * factor), retryAfter);
      return withinDeadline(() => abortableSleep(Math.min(delay, timeout), signal));
    },

    async read(url: string, init: RequestInit, phase: "status" | "result" = "status") {
      const label = phase === "status" ? "查询任务" : "获取结果";
      let retried = false;
      const data = await withinDeadline(() => readProviderResource(
        url,
        { ...init, signal },
        async (response) => {
          retryAfter = parseRetryAfterMs(response.headers.get("retry-after"));
          return readProviderJson(response);
        },
        {
          // Fail fast on a stuck status connection, but accommodate long-polling gateways on retry.
          timeoutMs: phase === "status" && video
            ? (attempt) => Math.min(120_000, 30_000 * 2 ** attempt)
            : 120_000,
          maxRetries: video ? 8 : 3,
          onRetry: async (reason, attempt, delay) => {
            retried = true;
            await options.onProgress?.(`${label}遇到 ${reason}，${Math.ceil(delay / 1000)} 秒后第 ${attempt} 次重试，沿用原任务`);
          }
        }
      ));
      if (retried) await options.onProgress?.(`${label}已恢复`);
      return data;
    }
  };
}
