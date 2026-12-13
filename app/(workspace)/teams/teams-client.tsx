"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { FolderKanban, LoaderCircle, Plus, Trash2, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

type Member = { user_id: string; username: string; name: string; role: "owner" | "admin" | "member"; is_active: boolean };
type Team = {
  id: string;
  name: string;
  description: string;
  owner_id: string | null;
  owner_username: string | null;
  role: "owner" | "admin" | "member";
  member_count: number;
  workflow_count: number;
  created_at: string;
  updated_at: string;
  members: Member[];
};

export function TeamsClient({ initialTeams, currentUser }: { initialTeams: Team[]; currentUser: { id: string; username: string; role: string } }) {
  const [teams, setTeams] = useState(initialTeams);
  const [selectedId, setSelectedId] = useState(initialTeams[0]?.id || "");
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [memberName, setMemberName] = useState("");
  const [memberRole, setMemberRole] = useState<"admin" | "member">("member");
  const selected = useMemo(() => teams.find((team) => team.id === selectedId) || teams[0] || null, [teams, selectedId]);
  const canManage = Boolean(selected && (currentUser.role === "admin" || selected.role === "owner" || selected.role === "admin"));

  async function reload(preferredId?: string) {
    const response = await fetch("/api/teams", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "无法读取团队");
    setTeams(data.teams);
    if (preferredId) setSelectedId(preferredId);
  }

  async function create() {
    if (!name.trim()) return toast.error("请填写团队名称");
    setBusy(true);
    try {
      const response = await fetch("/api/teams", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), description: description.trim() })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "创建失败");
      await reload(data.team.id);
      setCreateOpen(false);
      setName("");
      setDescription("");
      toast.success("团队已创建");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "创建失败");
    } finally {
      setBusy(false);
    }
  }

  async function addMember() {
    if (!selected || !memberName.trim()) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/teams/${selected.id}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: memberName.trim(), role: memberRole })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "添加成员失败");
      setMemberName("");
      await reload(selected.id);
      toast.success("成员已加入团队");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "添加成员失败");
    } finally {
      setBusy(false);
    }
  }

  async function removeMember(member: Member) {
    if (!selected) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/teams/${selected.id}/members/${member.user_id}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "移除成员失败");
      await reload(selected.id);
      toast.success("成员已移除");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "移除成员失败");
    } finally {
      setBusy(false);
    }
  }

  async function updateRole(member: Member, role: "admin" | "member") {
    if (!selected) return;
    await fetch(`/api/teams/${selected.id}/members/${member.user_id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role })
    });
    await reload(selected.id);
  }

  return (
    <div className="mx-auto max-w-[1320px] px-5 pb-24 pt-7 sm:px-8 lg:pb-12 lg:pt-9">
      <header className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--accent)]">Teams</div>
          <h1 className="text-3xl font-semibold tracking-[-0.045em]">团队协作</h1>
          <p className="mt-1.5 text-sm text-[var(--muted)]">创建团队，邀请成员，并把工作流共享给团队共同编辑。</p>
        </div>
        <Button size="lg" onClick={() => setCreateOpen(true)}><Plus className="size-4" /> 新建团队</Button>
      </header>

      <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
        <aside className="space-y-2">
          {teams.map((team) => (
            <button key={team.id} onClick={() => setSelectedId(team.id)} className={cn("w-full rounded-2xl border p-4 text-left transition", selected?.id === team.id ? "border-[var(--accent)]/35 bg-[var(--accent)]/[0.035]" : "border-white/[0.07] bg-white/[0.018] hover:border-white/[0.13]")}>
              <div className="flex items-center gap-2"><Users className="size-4 text-[var(--accent)]" /><span className="min-w-0 flex-1 truncate text-sm font-medium">{team.name}</span></div>
              <div className="mt-2 text-[10px] text-[var(--subtle)]">{team.member_count} 位成员 · {team.workflow_count} 个工作流</div>
              <div className="mt-3 flex items-center gap-1.5">
                {team.members.slice(0, 5).map((member) => <span key={member.user_id} className="grid size-6 place-items-center rounded-full bg-white/[0.07] text-[9px]">{member.username.slice(0, 1).toUpperCase()}</span>)}
              </div>
            </button>
          ))}
          {!teams.length ? <div className="rounded-2xl border border-dashed border-white/[0.08] p-6 text-center text-[11px] text-[var(--subtle)]">还没有团队，创建一个开始协作。</div> : null}
        </aside>

        {selected ? (
          <section className="panel rounded-2xl p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-xl font-semibold">{selected.name}</h2>
                <p className="mt-1 text-[12px] text-[var(--muted)]">{selected.description || "暂无团队说明"}</p>
                <div className="mt-2 text-[10px] text-[var(--subtle)]">负责人 @{selected.owner_username || "未知"} · 你的角色 {selected.role}</div>
              </div>
              <Link href="/projects" className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] px-3 py-2 text-[10px] text-[var(--muted)] hover:text-white"><FolderKanban className="size-3.5" /> 查看团队工作流</Link>
            </div>

            {canManage ? (
              <div className="mt-6 grid gap-2 sm:grid-cols-[1fr_120px_auto]">
                <Input value={memberName} onChange={(event) => setMemberName(event.target.value)} placeholder="输入用户名邀请成员" />
                <Select value={memberRole} onChange={(event) => setMemberRole(event.target.value as "admin" | "member")}><option value="member">成员</option><option value="admin">管理员</option></Select>
                <Button onClick={() => void addMember()} disabled={busy}>{busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <UserPlus className="size-3.5" />} 邀请</Button>
              </div>
            ) : null}

            <div className="mt-6 space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--subtle)]">成员</div>
              {selected.members.map((member) => (
                <div key={member.user_id} className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-white/[0.018] px-3 py-2.5">
                  <span className="grid size-8 place-items-center rounded-full bg-gradient-to-br from-[var(--accent)]/80 to-[#5d761e] text-[10px] font-bold text-[#121508]">{member.username.slice(0, 1).toUpperCase()}</span>
                  <div className="min-w-0 flex-1"><div className="truncate text-[12px] font-medium">@{member.username}</div><div className="text-[9px] text-[var(--subtle)]">{member.name}{member.is_active ? "" : " · 已停用"}</div></div>
                  {canManage && member.role !== "owner" ? (
                    <Select value={member.role} onChange={(event) => void updateRole(member, event.target.value as "admin" | "member")} className="h-7 w-24 text-[10px]"><option value="member">成员</option><option value="admin">管理员</option></Select>
                  ) : <span className="rounded-md border border-white/[0.07] px-2 py-1 text-[9px] text-[var(--subtle)]">{member.role}</span>}
                  {canManage && member.role !== "owner" ? <button onClick={() => void removeMember(member)} className="text-[var(--subtle)] hover:text-red-400"><Trash2 className="size-3.5" /></button> : null}
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogTitle>新建团队</DialogTitle>
          <DialogDescription>团队工作流对全部成员可见，成员可以共同编辑与运行。</DialogDescription>
          <div className="mt-5 space-y-4">
            <Field label="团队名称"><Input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：品牌内容组" /></Field>
            <Field label="团队说明"><Textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="这个团队负责什么？" className="min-h-20" /></Field>
            <div className="flex justify-end"><Button onClick={() => void create()} disabled={busy}>{busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} 创建团队</Button></div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}