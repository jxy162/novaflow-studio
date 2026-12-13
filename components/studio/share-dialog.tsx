"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, Plus, Save, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/primitives";

type Team = { id: string; name: string; role: string };
type Collaborator = { id?: string; username: string; name?: string; role: "editor" | "viewer" };

export function ShareDialog({
  workflowId,
  open,
  onOpenChange,
  onSaved
}: {
  workflowId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamId, setTeamId] = useState("");
  const [collaborators, setCollaborators] = useState<Collaborator[]>([]);
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<"editor" | "viewer">("editor");

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    fetch(`/api/workflows/${workflowId}/share`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "无法读取共享设置");
        setTeams(data.teams || []);
        setTeamId(data.workflow?.teamId || "");
        setCollaborators((data.collaborators || []).map((item: Collaborator) => ({ ...item, role: item.role || "editor" })));
      })
      .catch((error) => toast.error(error instanceof Error ? error.message : "无法读取共享设置"))
      .finally(() => setLoading(false));
  }, [open, workflowId]);

  function addCollaborator() {
    const value = username.trim();
    if (!value) return;
    if (collaborators.some((item) => item.username.toLowerCase() === value.toLowerCase())) {
      toast.error("该协作者已在列表中");
      return;
    }
    setCollaborators((current) => [...current, { username: value, role }]);
    setUsername("");
  }

  async function save() {
    setSaving(true);
    try {
      const response = await fetch(`/api/workflows/${workflowId}/share`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId: teamId || null,
          collaborators: collaborators.map((item) => ({ username: item.username, role: item.role }))
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "保存共享设置失败");
      toast.success("共享与协作设置已保存");
      onSaved?.();
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存共享设置失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <div className="mb-5 flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-[var(--accent)]/[0.08] text-[var(--accent)]"><Users className="size-5" /></div>
          <div>
            <DialogTitle>共享与协作</DialogTitle>
            <DialogDescription>把工作流共享到团队，或邀请指定成员共同编辑。</DialogDescription>
          </div>
        </div>

        {loading ? (
          <div className="grid min-h-40 place-items-center text-[var(--subtle)]"><LoaderCircle className="size-5 animate-spin" /></div>
        ) : (
          <div className="space-y-5">
            <Field label="所属团队">
              <Select value={teamId} onChange={(event) => setTeamId(event.target.value)}>
                <option value="">个人项目</option>
                {teams.map((team) => <option key={team.id} value={team.id}>{team.name} · {team.role}</option>)}
              </Select>
            </Field>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[12px] font-semibold text-[var(--muted-strong)]">指定协作者</span>
                <span className="text-[9px] text-[var(--subtle)]">按用户名邀请</span>
              </div>
              <div className="grid grid-cols-[1fr_110px_auto] gap-2">
                <Input value={username} onChange={(event) => setUsername(event.target.value)} placeholder="用户名" onKeyDown={(event) => { if (event.key === "Enter") addCollaborator(); }} />
                <Select value={role} onChange={(event) => setRole(event.target.value as "editor" | "viewer")}>
                  <option value="editor">可编辑</option>
                  <option value="viewer">只读</option>
                </Select>
                <Button variant="secondary" onClick={addCollaborator}><Plus className="size-3" /></Button>
              </div>
              <div className="mt-3 space-y-2">
                {collaborators.map((item, index) => (
                  <div key={item.username + index} className="flex items-center gap-2 rounded-lg border border-white/[0.06] bg-white/[0.018] px-3 py-2">
                    <span className="min-w-0 flex-1 truncate text-[11px]">@{item.username}{item.name ? <span className="ml-2 text-[9px] text-[var(--subtle)]">{item.name}</span> : null}</span>
                    <Select value={item.role} onChange={(event) => setCollaborators((current) => current.map((value, i) => i === index ? { ...value, role: event.target.value as "editor" | "viewer" } : value))} className="h-7 w-24 text-[10px]">
                      <option value="editor">可编辑</option>
                      <option value="viewer">只读</option>
                    </Select>
                    <button onClick={() => setCollaborators((current) => current.filter((_, i) => i !== index))} className="text-[var(--subtle)] hover:text-red-400"><Trash2 className="size-3" /></button>
                  </div>
                ))}
                {!collaborators.length ? <p className="rounded-lg border border-dashed border-white/[0.07] px-3 py-4 text-center text-[10px] text-[var(--subtle)]">暂无协作者，团队成员可直接访问共享工作流。</p> : null}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>取消</Button>
              <Button onClick={() => void save()} disabled={saving}>{saving ? <LoaderCircle className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} 保存共享</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}