"use client";

import { useState } from "react";
import {
  Check,
  KeyRound,
  LoaderCircle,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  UserRound,
  Users,
  X
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/primitives";
import type { AdminUser } from "@/lib/admin";
import { cn, formatDate } from "@/lib/utils";

type UserForm = {
  username: string;
  password: string;
  name: string;
  email: string;
  role: "admin" | "user";
  tokenLimit: number;
  isActive: boolean;
};

const EMPTY_FORM: UserForm = {
  username: "",
  password: "",
  name: "",
  email: "",
  role: "user",
  tokenLimit: 0,
  isActive: true
};

export function AdminUsersClient({ initialUsers, currentUserId }: { initialUsers: AdminUser[]; currentUserId: string }) {
  const [users, setUsers] = useState(initialUsers);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [form, setForm] = useState<UserForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  async function loadUsers(value = search) {
    setLoading(true);
    try {
      const response = await fetch(`/api/admin/users?q=${encodeURIComponent(value)}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "读取用户失败");
      setUsers(data.users);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "读取用户失败");
    } finally {
      setLoading(false);
    }
  }

  function openCreate() {
    setForm(EMPTY_FORM);
    setCreateOpen(true);
  }

  function openEdit(user: AdminUser) {
    setForm({
      username: user.username,
      password: "",
      name: user.name,
      email: user.email || "",
      role: user.role,
      tokenLimit: Number(user.token_limit || 0),
      isActive: user.is_active
    });
    setEditing(user);
  }

  async function createUser() {
    setSaving(true);
    try {
      const response = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: form.username,
          password: form.password,
          name: form.name || form.username,
          email: form.email || null,
          role: form.role,
          tokenLimit: form.tokenLimit
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "创建失败");
      toast.success("用户已创建");
      setCreateOpen(false);
      await loadUsers();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "创建失败");
    } finally {
      setSaving(false);
    }
  }

  async function saveUser() {
    if (!editing) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/admin/users/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          email: form.email || null,
          role: form.role,
          isActive: form.isActive,
          tokenLimit: form.tokenLimit,
          ...(form.password ? { password: form.password } : {})
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "保存失败");
      toast.success("用户信息已更新");
      setEditing(null);
      await loadUsers();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1380px] px-5 pb-24 pt-7 sm:px-8 lg:px-10 lg:pb-12 lg:pt-9">
      <header className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]"><Users className="size-3.5" /> User management</div>
          <h1 className="text-3xl font-semibold tracking-[-0.045em]">用户管理</h1>
          <p className="mt-1.5 text-sm text-[var(--muted)]">管理账号角色、启用状态、Token 配额与用量。</p>
        </div>
        <Button size="lg" onClick={openCreate}><Plus className="size-4" /> 创建用户</Button>
      </header>

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-xs text-[var(--subtle)]">共 {users.length} 个账号</div>
        <div className="flex w-full gap-2 sm:max-w-md">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--subtle)]" />
            <Input value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void loadUsers(); }} placeholder="搜索用户名、邮箱或名称" className="pl-9" />
          </div>
          <Button variant="secondary" onClick={() => void loadUsers()} disabled={loading}>{loading ? <LoaderCircle className="size-4 animate-spin" /> : <Search className="size-4" />}</Button>
        </div>
      </div>

      <div className="panel overflow-hidden rounded-2xl">
        <div className="hidden grid-cols-[1.35fr_.55fr_.5fr_.8fr_.65fr_.45fr] gap-4 border-b border-white/[0.065] px-5 py-3 text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--muted)] lg:grid">
          <span>用户</span><span>角色</span><span>状态</span><span>Token 用量 / 配额</span><span>内容</span><span>操作</span>
        </div>
        <div className="divide-y divide-white/[0.05]">
          {users.map((user) => {
            const used = Number(user.tokens || 0);
            const limit = Number(user.token_limit || 0);
            const percent = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
            return (
              <div key={user.id} className="grid gap-3 px-5 py-4 lg:grid-cols-[1.35fr_.55fr_.5fr_.8fr_.65fr_.45fr] lg:items-center lg:gap-4">
                <div className="flex min-w-0 items-center gap-3">
                  <div className={cn("grid size-9 shrink-0 place-items-center rounded-full text-xs font-semibold", user.role === "admin" ? "bg-[var(--accent)]/15 text-[var(--accent)]" : "bg-white/[0.05] text-[var(--muted)]")}>{user.username.slice(0, 1).toUpperCase()}</div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5"><span className="truncate text-sm font-medium">{user.username}</span>{user.id === currentUserId ? <span className="text-[8px] text-[var(--accent)]">YOU</span> : null}</div>
                    <div className="truncate text-[10px] text-[var(--subtle)]">{user.email || user.name} · {user.last_login_at ? formatDate(user.last_login_at, true) : "从未登录"}</div>
                  </div>
                </div>
                <Badge className={user.role === "admin" ? "badge-running" : "badge-neutral"}>{user.role === "admin" ? <><ShieldCheck className="size-2.5" /> 管理员</> : <><UserRound className="size-2.5" /> 用户</>}</Badge>
                <Badge className={user.is_active ? "badge-success" : "badge-danger"}>{user.is_active ? "启用" : "停用"}</Badge>
                <div>
                  <div className="flex justify-between text-[10px] text-[var(--muted)]"><span>{used.toLocaleString("zh-CN")}</span><span>{limit > 0 ? limit.toLocaleString("zh-CN") : "不限"}</span></div>
                  <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/[0.06]"><div className={cn("h-full rounded-full", percent >= 90 ? "bg-[var(--danger)]" : "bg-[var(--accent)]")} style={{ width: `${percent}%` }} /></div>
                  <div className="mt-1 text-[9px] text-[var(--muted)]">本月 {Number(user.month_tokens || 0).toLocaleString("zh-CN")}</div>
                </div>
                <div className="text-[10px] text-[var(--muted)]">{user.workflows} 工作流<br />{user.runs} 次运行 · {user.active_runs} 活跃</div>
                <div className="flex justify-end gap-1">
                  <Button variant="ghost" size="icon" className="size-8" onClick={() => openEdit(user)} title="编辑用户"><Pencil className="size-3.5" /></Button>
                </div>
                <div className="text-[10px] text-[var(--muted)] lg:hidden">最近登录：{user.last_login_at ? formatDate(user.last_login_at, true) : "从未"}</div>
              </div>
            );
          })}
          {!users.length ? <div className="px-5 py-16 text-center text-xs text-[var(--subtle)]">没有匹配的用户</div> : null}
        </div>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-xl">
          <DialogTitle>创建用户</DialogTitle>
          <DialogDescription>管理员可直接创建账号并设置角色与 Token 配额。</DialogDescription>
          <UserFields form={form} setForm={setForm} creating />
          <div className="mt-6 flex justify-end gap-2 border-t border-white/[0.065] pt-5">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>取消</Button>
            <Button onClick={() => void createUser()} disabled={saving || !form.username || !form.password}>{saving ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />}创建</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editing)} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-w-xl">
          <DialogTitle>编辑用户</DialogTitle>
          <DialogDescription>{editing ? `@${editing.username}` : ""} · 最近登录 {editing?.last_login_at ? formatDate(editing.last_login_at, true) : "从未"}</DialogDescription>
          <UserFields form={form} setForm={setForm} editing={editing} currentUserId={currentUserId} />
          <div className="mt-6 flex justify-end gap-2 border-t border-white/[0.065] pt-5">
            <Button variant="ghost" onClick={() => setEditing(null)}>取消</Button>
            <Button onClick={() => void saveUser()} disabled={saving}>{saving ? <LoaderCircle className="size-4 animate-spin" /> : <Check className="size-4" />}保存</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function UserFields({ form, setForm, creating, editing, currentUserId }: { form: UserForm; setForm: (form: UserForm) => void; creating?: boolean; editing?: AdminUser | null; currentUserId?: string }) {
  const isSelf = editing?.id === currentUserId;
  return (
    <div className="mt-5 grid gap-4 sm:grid-cols-2">
      <Field label="用户名"><Input value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} readOnly={!creating} className={!creating ? "opacity-60" : ""} /></Field>
      <Field label={creating ? "初始密码" : "重置密码"} hint={creating ? "至少 8 位" : "留空不修改"}><div className="relative"><KeyRound className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--subtle)]" /><Input type="password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} className="pl-9" /></div></Field>
      <Field label="显示名称"><Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
      <Field label="邮箱" hint="可选"><Input value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></Field>
      <Field label="角色"><Select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value as "admin" | "user" })} disabled={isSelf}><option value="user">普通用户</option><option value="admin">管理员</option></Select></Field>
      <Field label="启用状态"><Select value={form.isActive ? "active" : "disabled"} onChange={(event) => setForm({ ...form, isActive: event.target.value === "active" })} disabled={isSelf}><option value="active">启用</option><option value="disabled">停用</option></Select></Field>
      <Field label="Token 配额" hint="0 表示不限" className="sm:col-span-2"><Input type="number" min={0} step={1000} value={form.tokenLimit} onChange={(event) => setForm({ ...form, tokenLimit: Number(event.target.value) })} /></Field>
    </div>
  );
}
