"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  Globe,
  LoaderCircle,
  Power,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
  TriangleAlert
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type McpConnection = {
  url: string;
  urlWithToken: string | null;
  headers: Record<string, string>;
};

type McpState = {
  enabled: boolean;
  token: string;
  hasToken: boolean;
  connection: {
    streamableHttp: McpConnection;
    sse: McpConnection;
    stdio: {
      command: string;
      args: string[];
      env: Record<string, string>;
    } | null;
  };
  transports: string[];
};

type TransportTab = "http" | "sse" | "stdio";

const CAPABILITIES = [
  "读取工作流、节点目录、模型服务、资产与运行记录",
  "创建、修改、校验、删除工作流；编辑时间轴与 3D 运镜配置",
  "导入本地文件 / URL / Data URL 素材；查看图片、视频抽帧与音频",
  "启动、等待、取消视频生成任务并取回输出资产"
];

function buildConfig(data: McpState, tab: TransportTab) {
  if (tab === "stdio" && data.connection.stdio) {
    return {
      mcpServers: {
        "novaflow-studio": {
          command: data.connection.stdio.command,
          args: data.connection.stdio.args,
          env: data.connection.stdio.env
        }
      }
    };
  }
  const connection = tab === "sse" ? data.connection.sse : data.connection.streamableHttp;
  return {
    mcpServers: {
      "novaflow-studio": {
        url: connection.urlWithToken || connection.url,
        ...(connection.urlWithToken ? {} : { headers: connection.headers })
      }
    }
  };
}

export function McpSettingsClient() {
  const [state, setState] = useState<McpState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TransportTab>("http");
  const [showToken, setShowToken] = useState(false);
  const [rotateOpen, setRotateOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await fetch("/api/desktop/mcp", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "读取 MCP 设置失败");
      setState(data as McpState);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "读取 MCP 设置失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function action(name: "enable" | "disable" | "rotate") {
    setBusy(name);
    setError(null);
    try {
      const response = await fetch("/api/desktop/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: name })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "MCP 设置更新失败");
      setState(data as McpState);
      setRotateOpen(false);
      toast.success(name === "enable" ? "MCP 服务已开启" : name === "disable" ? "MCP 服务已停用" : "MCP Token 已轮换");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "MCP 设置更新失败";
      setError(message);
      toast.error(message);
    } finally {
      setBusy(null);
    }
  }

  async function copyText(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      toast.success("已复制");
      window.setTimeout(() => setCopied((current) => (current === id ? null : current)), 1800);
    } catch {
      toast.error("复制失败，请手动选择文本复制");
    }
  }

  const config = useMemo(() => (state ? buildConfig(state, tab) : null), [state, tab]);
  const configText = config ? JSON.stringify(config, null, 2) : "";
  const stdioAvailable = Boolean(state?.connection.stdio);

  return (
    <div className="mx-auto max-w-5xl px-5 pb-24 pt-7 sm:px-8 lg:pb-12 lg:pt-9" data-testid="mcp-settings">
      <header className="mb-8">
        <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]">
          <Server className="size-3.5" /> Agent Integration
        </div>
        <h1 className="text-3xl font-semibold tracking-[-0.045em]">MCP 服务</h1>
        <p className="mt-1.5 max-w-3xl text-sm leading-6 text-[var(--muted)]">
          让 Claude Desktop、Cursor、Codex 等外部 Agent 通过 MCP 接入本地桌面版，读取素材与工作流、编辑节点与时间轴、启动并监控完整的视频生成流程。仅本地桌面版可用，线上 Web 端不开放 MCP。
        </p>
      </header>

      {loading ? (
        <div className="panel flex items-center justify-center gap-2 rounded-2xl p-10 text-sm text-[var(--muted)]">
          <LoaderCircle className="size-4 animate-spin" /> 读取 MCP 设置…
        </div>
      ) : error && !state ? (
        <div className="panel rounded-2xl p-6">
          <p className="text-sm text-red-300">{error}</p>
          <Button className="mt-4" variant="secondary" onClick={() => void load()}>
            <RefreshCw className="size-3.5" /> 重试
          </Button>
        </div>
      ) : state ? (
        <>
          <section className="panel rounded-2xl p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div
                  className={cn(
                    "grid size-10 shrink-0 place-items-center rounded-xl",
                    state.enabled ? "bg-[var(--accent)]/[0.1] text-[var(--accent)]" : "bg-white/[0.04] text-[var(--subtle)]"
                  )}
                >
                  <Power className="size-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold">服务状态</h2>
                    <span
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.08em]",
                        state.enabled
                          ? "border-[var(--success)]/20 bg-[var(--success)]/[0.07] text-[var(--success)]"
                          : "border-white/[0.08] bg-white/[0.025] text-[var(--subtle)]"
                      )}
                    >
                      {state.enabled ? "运行中" : "未开启"}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-5 text-[var(--subtle)]">
                    开启后外部 Agent 可通过本机地址与 token 访问。需要 NovaFlow Studio 桌面版保持运行；请只使用受信任的 Agent 客户端。
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {state.enabled ? (
                  <Button variant="secondary" onClick={() => void action("disable")} disabled={Boolean(busy)}>
                    {busy === "disable" ? <LoaderCircle className="size-3.5 animate-spin" /> : <Power className="size-3.5" />}
                    停用服务
                  </Button>
                ) : (
                  <Button onClick={() => void action("enable")} disabled={Boolean(busy)} data-testid="mcp-enable-button">
                    {busy === "enable" ? <LoaderCircle className="size-3.5 animate-spin" /> : <Power className="size-3.5" />}
                    开启 MCP 服务
                  </Button>
                )}
                <Button variant="secondary" onClick={() => setRotateOpen(true)} disabled={Boolean(busy) || !state.enabled}>
                  <RefreshCw className="size-3.5" /> 轮换 Token
                </Button>
              </div>
            </div>

            <div className="mt-5 grid gap-3 lg:grid-cols-[1fr_auto]">
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-3">
                <div className="text-[9px] font-semibold uppercase tracking-[0.12em] text-[var(--subtle)]">访问 Token</div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <code className="min-w-0 flex-1 break-all font-mono text-[10px] leading-5 text-[var(--muted-strong)]">
                    {state.hasToken ? (showToken ? state.token : `${state.token.slice(0, 8)}••••••••••••••••${state.token.slice(-4)}`) : "尚未生成，开启服务后自动生成"}
                  </code>
                  {state.hasToken ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowToken((value) => !value)}
                        className="rounded-md border border-white/[0.07] px-2 py-1 text-[9px] text-[var(--muted)] hover:bg-white/[0.05]"
                      >
                        {showToken ? "隐藏" : "显示"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyText(state.token, "token")}
                        className="inline-flex items-center gap-1 rounded-md border border-white/[0.07] px-2 py-1 text-[9px] text-[var(--muted)] hover:bg-white/[0.05]"
                      >
                        {copied === "token" ? <Check className="size-3 text-[var(--success)]" /> : <Copy className="size-3" />}
                        复制 Token
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
              <div className="flex items-center gap-2 text-[10px] text-[var(--subtle)]">
                <ShieldCheck className="size-3.5 text-[var(--success)]" />
                仅本机 loopback，token 校验
              </div>
            </div>

            {error ? (
              <p className="mt-4 rounded-xl border border-red-400/15 bg-red-500/[0.06] px-3 py-2 text-[11px] text-red-200" role="alert">
                {error}
              </p>
            ) : null}
          </section>

          <section className="panel mt-5 rounded-2xl p-5 sm:p-6">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-sm font-semibold">连接外部 Agent</h2>
                <p className="mt-0.5 text-[11px] leading-5 text-[var(--subtle)]">
                  选择传输方式并复制配置到 MCP 客户端。HTTP / SSE 可直接连接；stdio 适合只支持命令行启动的客户端。
                </p>
              </div>
              <div className="flex shrink-0 rounded-xl border border-white/[0.07] bg-white/[0.018] p-1">
                {(
                  [
                    ["http", "Streamable HTTP", Globe],
                    ["sse", "SSE", Server],
                    ["stdio", "stdio", Terminal]
                  ] as const
                ).map(([id, label, Icon]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    disabled={id === "stdio" && !stdioAvailable}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[10px] transition disabled:cursor-not-allowed disabled:opacity-40",
                      tab === id ? "bg-[var(--accent)]/[0.1] text-[var(--accent)]" : "text-[var(--subtle)] hover:text-[var(--text)]"
                    )}
                  >
                    <Icon className="size-3" /> {label}
                  </button>
                ))}
              </div>
            </div>

            {!state.enabled ? (
              <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-400/15 bg-amber-400/[0.05] px-3 py-2.5 text-[10px] leading-5 text-amber-200">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                服务当前未开启；请先点击上方「开启 MCP 服务」。以下配置在开启后可被客户端使用。
              </div>
            ) : null}

            <div className="relative overflow-hidden rounded-xl border border-white/[0.07] bg-[#080a0c]">
              <div className="flex items-center justify-between border-b border-white/[0.055] px-3 py-2">
                <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-[var(--subtle)]">
                  {tab === "stdio" ? "mcp client stdio config" : `mcp ${tab} config`}
                </span>
                <button
                  type="button"
                  onClick={() => void copyText(configText, `config-${tab}`)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[9px] text-[var(--muted)] transition hover:bg-white/[0.06] hover:text-white"
                >
                  {copied === `config-${tab}` ? <Check className="size-3 text-[var(--success)]" /> : <Copy className="size-3" />}
                  复制配置
                </button>
              </div>
              <pre className="scrollbar-thin overflow-x-auto p-3 font-mono text-[10px] leading-5 text-[var(--muted-strong)]">{configText}</pre>
            </div>

            {tab === "http" ? (
              <p className="mt-3 text-[10px] leading-5 text-[var(--subtle)]">
                Streamable HTTP 是现代 MCP 客户端的首选；URL 可带 <code className="text-[var(--muted)]">?token=</code>，也可用 <code className="text-[var(--muted)]">Authorization: Bearer</code> 请求头。
              </p>
            ) : null}
            {tab === "sse" ? (
              <p className="mt-3 text-[10px] leading-5 text-[var(--subtle)]">
                SSE 为旧版 MCP 客户端兼容入口；支持 <code className="text-[var(--muted)]">?token=</code> 查询参数，无法设置请求头的客户端可直接使用带 token 的 URL。
              </p>
            ) : null}
            {tab === "stdio" ? (
              <p className="mt-3 text-[10px] leading-5 text-[var(--subtle)]">
                stdio 配置通过 NovaFlow 可执行文件以 Node 模式启动内嵌桥接脚本，再连接本机 MCP 服务；需要桌面应用正在运行。若客户端不支持 env 字段，请改用 HTTP 或 SSE。
              </p>
            ) : null}
          </section>

          <section className="mt-5 grid gap-4 lg:grid-cols-[1.1fr_.9fr]">
            <div className="panel rounded-2xl p-5">
              <h2 className="text-sm font-semibold">可用能力</h2>
              <ul className="mt-3 space-y-2">
                {CAPABILITIES.map((item) => (
                  <li key={item} className="flex gap-2 text-[11px] leading-5 text-[var(--muted)]">
                    <Check className="mt-1 size-3 shrink-0 text-[var(--accent)]" /> {item}
                  </li>
                ))}
              </ul>
            </div>
            <div className="panel rounded-2xl p-5">
              <h2 className="text-sm font-semibold">使用提示</h2>
              <ol className="mt-3 list-inside list-decimal space-y-2 text-[11px] leading-5 text-[var(--muted)]">
                <li>开启服务并复制上面对应客户端的配置。</li>
                <li>将配置加入 Claude Desktop / Cursor / Codex 等客户端的 MCP 设置并重启该客户端。</li>
                <li>保持 NovaFlow Studio 本地版运行，然后在外部 Agent 中选择 NovaFlow MCP 工具。</li>
                <li>MCP 可启动真实生成任务并产生费用；请只配置受信任的 Agent。Token 泄露时可立即轮换。</li>
              </ol>
            </div>
          </section>
        </>
      ) : null}

      <Dialog open={rotateOpen} onOpenChange={(open) => { if (!busy) setRotateOpen(open); }}>
        <DialogContent className="max-w-md">
          <DialogTitle>轮换 MCP Token？</DialogTitle>
          <DialogDescription>
            生成新 token 后，已配置的旧客户端会立即失效，需要重新复制上新配置。
          </DialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRotateOpen(false)} disabled={Boolean(busy)}>取消</Button>
            <Button onClick={() => void action("rotate")} disabled={Boolean(busy)} data-testid="mcp-rotate-confirm">
              {busy === "rotate" ? <LoaderCircle className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
              确认轮换
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
