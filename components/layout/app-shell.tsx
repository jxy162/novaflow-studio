"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bot,
  Boxes,
  ChevronRight,
  Clapperboard,
  Film,
  FolderKanban,
  HardDrive,
  Images,
  Info,
  LayoutDashboard,
  LogOut,
  Plus,
  Server,
  ShieldCheck,
  Sparkles,
  UserRound,
  Users,
  UsersRound,
  WandSparkles
} from "lucide-react";
import { Logo } from "./logo";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SessionUser } from "@/lib/auth";

const WORKSPACE_NAV = [
  { href: "/", label: "概览", icon: LayoutDashboard },
  { href: "/projects", label: "项目", icon: FolderKanban },
  { href: "/storyboards", label: "分镜表", icon: Film },
  { href: "/characters", label: "人物定义", icon: UsersRound },
  { href: "/white-models", label: "白模设计", icon: WandSparkles },
  { href: "/teams", label: "团队", icon: Users },
  { href: "/assets", label: "资产库", icon: Images },
  { href: "/runs", label: "运行记录", icon: Clapperboard },
  { href: "/about", label: "关于与更新", icon: Info }
];

const ADMIN_NAV = [
  { href: "/admin", label: "管理后台", icon: ShieldCheck },
  { href: "/admin/users", label: "用户管理", icon: Users },
  { href: "/settings/providers", label: "模型配置", icon: Boxes },
  { href: "/settings/agent", label: "AI 助手", icon: Bot }
];

const DESKTOP_ADMIN_NAV = [
  ...ADMIN_NAV.filter((item) => item.href !== "/admin/users"),
  { href: "/settings/storage", label: "本地存储", icon: HardDrive },
  { href: "/settings/mcp", label: "MCP 服务", icon: Server }
];

export function AppShell({ user, children, desktopMode = false }: { user: SessionUser; children: React.ReactNode; desktopMode?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const activeAdminNav = desktopMode ? DESKTOP_ADMIN_NAV : ADMIN_NAV;
  const mobileNav = desktopMode
    ? [...WORKSPACE_NAV, { href: "/admin", label: "监控", icon: ShieldCheck }]
    : user.role === "admin"
      ? [...WORKSPACE_NAV, ADMIN_NAV[0]]
      : [...WORKSPACE_NAV, { href: "/account", label: "账户", icon: UserRound }];

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  function navLink(item: { href: string; label: string; icon: typeof LayoutDashboard }) {
    const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
    return (
      <Link
        key={item.href}
        href={item.href}
        className={cn(
          "group flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-[var(--muted)] transition",
          active
            ? "bg-white/[0.07] text-[var(--text)] shadow-[inset_0_1px_0_rgba(255,255,255,.04)]"
            : "hover:bg-white/[0.035] hover:text-[var(--text)]"
        )}
      >
        <item.icon className={cn("size-4", active ? "text-[var(--accent)]" : "text-[var(--subtle)]")} />
        {item.label}
        {active ? <ChevronRight className="ml-auto size-3 text-[var(--subtle)]" /> : null}
      </Link>
    );
  }

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[232px_1fr]">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[232px] flex-col border-r border-white/[0.065] bg-[#0b0c0f]/92 backdrop-blur-xl lg:flex">
        <div className="flex h-[68px] items-center px-5">
          <Logo />
        </div>
        <div className="px-3">
          <Button asChild size="sm" className="mb-5 w-full justify-between !text-[#101304] hover:!text-[#101304]">
            <Link href="/projects?create=1">
              <span className="inline-flex items-center gap-2">
                <Plus className="size-3.5" />
                新建工作流
              </span>
              <span className="rounded-md bg-black/10 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-black/60">N</span>
            </Link>
          </Button>
        </div>
        <nav className="flex-1 space-y-1 px-3">
          <div className="mb-2 px-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--subtle)]">
            Workspace
          </div>
          {WORKSPACE_NAV.map(navLink)}
          {user.role === "admin" ? (
            <>
              <div className="mb-2 mt-5 px-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--subtle)]">
                Administration
              </div>
              {activeAdminNav.map(navLink)}
            </>
          ) : null}
          {!desktopMode ? (
            <>
              <div className="mb-2 mt-5 px-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--subtle)]">
                Account
              </div>
              {navLink({ href: "/account", label: "账户设置", icon: UserRound })}
            </>
          ) : null}
        </nav>
        <div className="p-3">
          <div className="mb-3 rounded-xl border border-white/[0.065] bg-white/[0.025] p-3">
            <div className="flex items-center gap-2 text-[11px] font-medium text-[var(--muted-strong)]">
              <Sparkles className="size-3.5 text-[var(--accent)]" />
              Worker 已就绪
              <span className="ml-auto size-1.5 rounded-full bg-[var(--success)] shadow-[0_0_8px_var(--success)]" />
            </div>
            <p className="mt-1.5 text-[10px] leading-4 text-[var(--subtle)]">
              模型任务由独立 Worker 异步执行
            </p>
          </div>
          <div className="flex items-center gap-2 rounded-xl px-2 py-2">
            <Link href={desktopMode ? "/" : "/account"} className="grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[var(--accent)]/80 to-[#5d761e] text-[11px] font-bold text-[#121508]">
              {user.username.slice(0, 1).toUpperCase()}
            </Link>
            <Link href={desktopMode ? "/" : "/account"} className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-xs font-medium">{user.username}</span>
                <span className="rounded bg-[var(--accent)]/[0.08] px-1 py-0.5 text-[8px] uppercase tracking-[0.08em] text-[var(--accent)]">
                  {desktopMode ? "Desktop" : user.role === "admin" ? "Admin" : "User"}
                </span>
              </div>
              <div className="truncate text-[10px] text-[var(--subtle)]">{desktopMode ? "本地工作区" : user.email || "本地账号"}</div>
            </Link>
            {!desktopMode ? (
              <button
                onClick={logout}
                className="grid size-7 place-items-center rounded-lg text-[var(--subtle)] transition hover:bg-white/[0.05] hover:text-white"
                title="退出登录"
              >
                <LogOut className="size-3.5" />
              </button>
            ) : null}
          </div>
        </div>
      </aside>

      <div className="lg:col-start-2">
        <header className="sticky top-0 z-30 flex h-[60px] items-center justify-between border-b border-white/[0.065] bg-[#090a0c]/80 px-4 backdrop-blur-xl lg:hidden">
          <Logo />
          <Button asChild size="sm">
            <Link href="/projects?create=1">
              <Plus className="size-3.5" />
              新建
            </Link>
          </Button>
        </header>
        <main className="min-h-screen">{children}</main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-40 flex h-16 items-center justify-around border-t border-white/[0.08] bg-[#0c0d10]/95 px-2 backdrop-blur-xl lg:hidden">
        {mobileNav.map((item) => {
          const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex min-w-14 flex-col items-center gap-1 rounded-lg py-1 text-[9px]",
                active ? "text-[var(--accent)]" : "text-[var(--subtle)]"
              )}
            >
              <item.icon className="size-4.5" />
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
