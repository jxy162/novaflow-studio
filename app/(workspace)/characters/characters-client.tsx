"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Check,
  Image as ImageIcon,
  Link2,
  LoaderCircle,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
  UserRound,
  UsersRound,
  WandSparkles
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/primitives";
import { cn, formatDate } from "@/lib/utils";
import {
  CHARACTER_COLOR_PRESETS,
  CHARACTER_ROLE_SUGGESTIONS,
  createDefaultWhiteModelLayout,
  parseAliasList,
  type CharacterInput,
  type CharacterRelation
} from "@/lib/character";

type CharacterItem = CharacterInput & {
  id: string;
  version: number;
  updatedAt?: string;
  coverThumbnailUrl?: string | null;
  coverUrl?: string | null;
};

type ImageAsset = { id: string; name: string; url: string; thumbnailUrl: string | null; width: number | null; height: number | null };

type DraftState = {
  name: string;
  aliasesText: string;
  role: string;
  identity: string;
  appearance: string;
  personality: string;
  prompt: string;
  assetIds: string[];
  coverAssetId: string | null;
  relations: CharacterRelation[];
  color: string;
  notes: string;
};

const RELATION_TYPES = ["主角搭档", "朋友", "恋人", "亲属", "对手", "主从", "同事", "导师", "其他"];

function emptyDraft(): DraftState {
  return {
    name: "",
    aliasesText: "",
    role: "主角",
    identity: "",
    appearance: "",
    personality: "",
    prompt: "",
    assetIds: [],
    coverAssetId: null,
    relations: [],
    color: CHARACTER_COLOR_PRESETS[0],
    notes: ""
  };
}

function draftFromCharacter(character: CharacterItem): DraftState {
  return {
    name: character.name,
    aliasesText: character.aliases.join("、"),
    role: character.role,
    identity: character.identity,
    appearance: character.appearance,
    personality: character.personality,
    prompt: character.prompt,
    assetIds: character.assetIds,
    coverAssetId: character.coverAssetId,
    relations: character.relations.map((relation) => ({ ...relation })),
    color: character.color || CHARACTER_COLOR_PRESETS[0],
    notes: character.notes
  };
}

function autoCharacterPrompt(draft: DraftState): string {
  const parts = [
    draft.name ? `角色「${draft.name}」` : "角色",
    draft.role ? `（${draft.role}）` : "",
    draft.identity ? `，${draft.identity}` : "",
    draft.appearance ? `。外貌与服装：${draft.appearance}` : "",
    draft.personality ? `。性格与表演气质：${draft.personality}` : "",
    "。保持同一人物身份、脸型、发型、服装与体型特征一致，不要与其他人混淆。"
  ];
  return parts.join("").slice(0, 2000);
}

export function CharactersClient({
  initialCharacters,
  assets
}: {
  initialCharacters: CharacterItem[];
  assets: ImageAsset[];
}) {
  const [characters, setCharacters] = useState(initialCharacters);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftState>(emptyDraft);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return characters;
    return characters.filter(
      (character) =>
        [character.name, ...character.aliases, character.role, character.identity, character.appearance]
          .join(" ")
          .toLowerCase()
          .includes(needle)
    );
  }, [characters, search]);

  function patchDraft(patch: Partial<DraftState>) {
    setDraft((current) => ({ ...current, ...patch }));
    setFormError(null);
  }

  function openCreate() {
    setEditingId(null);
    setDraft(emptyDraft());
    setFormError(null);
    setOpen(true);
  }

  function openEdit(character: CharacterItem) {
    setEditingId(character.id);
    setDraft(draftFromCharacter(character));
    setFormError(null);
    setOpen(true);
  }

  function toggleAsset(assetId: string) {
    setDraft((current) => {
      const selected = current.assetIds.includes(assetId);
      if (selected) {
        const assetIds = current.assetIds.filter((id) => id !== assetId);
        return {
          ...current,
          assetIds,
          coverAssetId: current.coverAssetId === assetId ? assetIds[0] || null : current.coverAssetId
        };
      }
      if (current.assetIds.length >= 8) {
        toast.info("每个人物最多引用 8 张素材");
        return current;
      }
      const assetIds = [...current.assetIds, assetId];
      return { ...current, assetIds, coverAssetId: current.coverAssetId || assetId };
    });
  }

  function addRelation() {
    setDraft((current) => ({
      ...current,
      relations: [
        ...current.relations,
        { targetCharacterId: null, targetName: "", type: "朋友", description: "" }
      ]
    }));
  }

  function updateRelation(index: number, patch: Partial<CharacterRelation>) {
    setDraft((current) => ({
      ...current,
      relations: current.relations.map((relation, relationIndex) => {
        if (relationIndex !== index) return relation;
        const next = { ...relation, ...patch };
        if (patch.targetCharacterId !== undefined) {
          const target = characters.find((item) => item.id === patch.targetCharacterId);
          next.targetName = target?.name || "";
        }
        return next;
      })
    }));
  }

  async function saveCharacter() {
    if (!draft.name.trim()) {
      setFormError("请填写人物名称");
      return;
    }
    setSaving(true);
    setFormError(null);
    const payload: CharacterInput = {
      name: draft.name.trim(),
      aliases: parseAliasList(draft.aliasesText),
      role: draft.role.trim() || "主角",
      identity: draft.identity.trim(),
      appearance: draft.appearance.trim(),
      personality: draft.personality.trim(),
      prompt: draft.prompt.trim(),
      assetIds: draft.assetIds,
      coverAssetId: draft.coverAssetId,
      relations: draft.relations.filter((relation) => relation.targetCharacterId || relation.targetName),
      color: draft.color,
      notes: draft.notes.trim()
    };
    try {
      const response = await fetch(editingId ? `/api/characters/${editingId}` : "/api/characters", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "保存失败");
      const saved = data.character as CharacterItem;
      setCharacters((current) =>
        editingId ? current.map((item) => (item.id === saved.id ? saved : item)) : [saved, ...current]
      );
      toast.success(editingId ? "人物定义已更新" : "人物定义已创建");
      setOpen(false);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function deleteCharacter(character: CharacterItem) {
    if (!window.confirm(`删除人物「${character.name}」？白模站位、分镜人物引用和其他人物的关系里也会移除该人物。`)) return;
    setDeletingId(character.id);
    try {
      const response = await fetch(`/api/characters/${character.id}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "删除失败");
      setCharacters((current) => current.filter((item) => item.id !== character.id));
      toast.success("人物定义已删除");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "删除失败");
    } finally {
      setDeletingId(null);
    }
  }

  const targetCandidates = characters.filter((character) => character.id !== editingId);

  return (
    <div className="mx-auto w-full max-w-[1480px] space-y-6 px-5 py-7 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">
            <UsersRound className="size-3.5" /> Character bible
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">人物定义</h1>
          <p className="mt-1.5 max-w-3xl text-[13px] leading-6 text-[var(--muted)]">
            为每个角色固定外貌、服装、性格、身份与人物关系，参考图直接引用素材库中的图片。在 Studio 的视频生成节点里选用人物与白模后，生成提示词会自动注入这些定义，帮助模型保持人物识别与关系一致。
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" asChild>
            <Link href="/white-models"><WandSparkles className="size-4" /> 白模设计</Link>
          </Button>
          <Button onClick={openCreate}><Plus className="size-4" /> 新建人物</Button>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <div className="panel flex items-center gap-3 rounded-2xl px-4 py-3.5">
          <div className="grid size-9 place-items-center rounded-xl bg-[var(--accent)]/[0.09] text-[var(--accent)]"><UserRound className="size-4" /></div>
          <div>
            <div className="text-[13px] font-semibold">{characters.length} 位人物</div>
            <div className="text-[11px] text-[var(--subtle)]">外貌 / 服装 / 性格 / 身份，一处定义多处复用</div>
          </div>
        </div>
        <div className="panel flex items-center gap-3 rounded-2xl px-4 py-3.5">
          <div className="grid size-9 place-items-center rounded-xl bg-sky-400/[0.08] text-sky-300"><ImageIcon className="size-4" /></div>
          <div>
            <div className="text-[13px] font-semibold">素材库参考图</div>
            <div className="text-[11px] text-[var(--subtle)]">与图片素材一样从资产库引用，不重复占用存储</div>
          </div>
        </div>
        <div className="panel flex items-center gap-3 rounded-2xl px-4 py-3.5">
          <div className="grid size-9 place-items-center rounded-xl bg-violet-400/[0.08] text-violet-300"><Link2 className="size-4" /></div>
          <div>
            <div className="text-[13px] font-semibold">人物关系</div>
            <div className="text-[11px] text-[var(--subtle)]">搭档 / 对立 / 亲属等关系随提示词一起注明</div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-80">
          <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--subtle)]" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索姓名、别名、身份或外貌..." className="pl-9" />
        </div>
        <div className="text-[11px] text-[var(--subtle)]">删除人物会同步清理白模站位与分镜人物引用；素材文件不会被删除</div>
      </div>

      {filtered.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {filtered.map((character) => (
            <div key={character.id} className="panel group overflow-hidden rounded-2xl transition hover:border-white/[0.15]">
              <div className="relative flex h-36 items-center justify-center overflow-hidden bg-gradient-to-br from-white/[0.04] to-black/25">
                {character.coverThumbnailUrl || character.coverUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={character.coverThumbnailUrl || character.coverUrl || ""} alt={character.name} className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]" />
                ) : (
                  <div className="grid size-16 place-items-center rounded-2xl text-2xl font-bold" style={{ color: character.color, backgroundColor: `${character.color}18`, border: `1px solid ${character.color}35` }}>
                    {character.name.slice(0, 1)}
                  </div>
                )}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-3">
                  <div className="flex items-end justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-[15px] font-semibold text-white">{character.name}</div>
                      <div className="mt-0.5 text-[10.5px] text-white/60">{character.aliases.length ? `别名：${character.aliases.join("、")}` : "未设置别名"}</div>
                    </div>
                    <Badge className="shrink-0 border-white/10 bg-black/35 text-white/80">{character.role || "角色"}</Badge>
                  </div>
                </div>
              </div>
              <div className="p-4">
                <p className="line-clamp-2 min-h-10 text-[12px] leading-5 text-[var(--muted)]">
                  {[character.identity, character.appearance, character.personality].filter(Boolean).join(" · ") || "尚未填写身份与外貌描述。"}
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5 text-[10px]">
                  <span className="rounded-md bg-white/[0.05] px-2 py-1 text-[var(--muted)]">参考图 {character.assetIds.length}</span>
                  <span className="rounded-md bg-white/[0.05] px-2 py-1 text-[var(--muted)]">关系 {character.relations.length}</span>
                  {character.updatedAt ? <span className="px-1 py-1 text-[var(--subtle)]">{formatDate(character.updatedAt)}</span> : null}
                </div>
                <div className="mt-3 flex items-center gap-1 border-t border-white/[0.055] pt-2.5">
                  <Button variant="ghost" size="sm" onClick={() => openEdit(character)}><Pencil className="size-3.5" /> 编辑</Button>
                  <Button variant="ghost" size="sm" className="ml-auto text-red-300/70 hover:text-red-200" onClick={() => deleteCharacter(character)} disabled={deletingId === character.id}>
                    {deletingId === character.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="panel grid place-items-center rounded-2xl px-6 py-16 text-center">
          <div className="grid size-14 place-items-center rounded-2xl border border-[var(--accent)]/20 bg-[var(--accent)]/[0.06] text-[var(--accent)]"><UsersRound className="size-6" /></div>
          <h2 className="mt-4 text-lg font-semibold">{search ? "没有匹配的人物" : "还没有人物定义"}</h2>
          <p className="mt-2 max-w-md text-[13px] leading-6 text-[var(--muted)]">
            {search ? "换一个关键词，或清空搜索。" : "先从素材库挑选角色参考图，再补充外貌、服装、身份与人物关系。之后可在分镜和视频生成节点里直接引用。"}
          </p>
          {!search ? <Button className="mt-5" onClick={openCreate}><Plus className="size-4" /> 创建第一个角色</Button> : null}
        </div>
      )}

      <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
        <DialogContent className="max-w-4xl">
          <DialogTitle>{editingId ? "编辑人物定义" : "新建人物定义"}</DialogTitle>
          <DialogDescription>人物参考图直接引用素材库图片。设置主参考图后，视频生成节点的「参考图策略」可以自动选用它。</DialogDescription>
          <div className="mt-5 space-y-4">
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_140px]">
              <label className="space-y-1.5">
                <span className="text-[11px] font-semibold text-[var(--muted-strong)]">姓名 *</span>
                <Input value={draft.name} onChange={(event) => patchDraft({ name: event.target.value })} placeholder="例如：林夏" autoFocus />
              </label>
              <label className="space-y-1.5">
                <span className="text-[11px] font-semibold text-[var(--muted-strong)]">别名 / 昵称</span>
                <Input value={draft.aliasesText} onChange={(event) => patchDraft({ aliasesText: event.target.value })} placeholder="小夏、夏姐（用、或逗号分隔）" />
              </label>
              <label className="space-y-1.5">
                <span className="text-[11px] font-semibold text-[var(--muted-strong)]">角色定位</span>
                <Select value={draft.role} onChange={(event) => patchDraft({ role: event.target.value })}>
                  {CHARACTER_ROLE_SUGGESTIONS.map((role) => <option key={role} value={role}>{role}</option>)}
                  {!CHARACTER_ROLE_SUGGESTIONS.includes(draft.role as (typeof CHARACTER_ROLE_SUGGESTIONS)[number]) ? <option value={draft.role}>{draft.role}</option> : null}
                </Select>
              </label>
            </div>
            <div className="grid grid-cols-8 gap-2">
              <span className="col-span-8 text-[11px] font-semibold text-[var(--muted-strong)]">人物标识色（用于白模站位与人物标记）</span>
              {CHARACTER_COLOR_PRESETS.map((color) => (
                <button key={color} type="button" onClick={() => patchDraft({ color })} className={cn("grid h-8 place-items-center rounded-lg border transition", draft.color === color ? "border-white/60" : "border-white/[0.08] hover:border-white/30")} style={{ backgroundColor: `${color}22` }} title={color} aria-label={`选择标识色 ${color}`}>
                  <span className="size-3.5 rounded-full" style={{ backgroundColor: color }}>{draft.color === color ? <Check className="mx-auto size-2.5 text-black/70" /> : null}</span>
                </button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5">
                <span className="text-[11px] font-semibold text-[var(--muted-strong)]">身份 / 背景</span>
                <Input value={draft.identity} onChange={(event) => patchDraft({ identity: event.target.value })} placeholder="例如：独立摄影师，前调查记者" />
              </label>
              <label className="space-y-1.5">
                <span className="text-[11px] font-semibold text-[var(--muted-strong)]">性格 / 表演气质</span>
                <Input value={draft.personality} onChange={(event) => patchDraft({ personality: event.target.value })} placeholder="例如：冷静敏锐，外冷内热" />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5">
                <span className="text-[11px] font-semibold text-[var(--muted-strong)]">外貌与服装特征（人物识别核心）</span>
                <Textarea value={draft.appearance} onChange={(event) => patchDraft({ appearance: event.target.value })} rows={3} placeholder="年龄感、发型、脸型、体型、标志性服装与配饰；越具体越利于模型保持人物一致。" className="text-[12px] leading-5" />
              </label>
              <label className="space-y-1.5">
                <span className="flex items-center justify-between text-[11px] font-semibold text-[var(--muted-strong)]">
                  <span>模型提示词（可选）</span>
                  <button type="button" className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--accent)] hover:underline" onClick={() => patchDraft({ prompt: autoCharacterPrompt(draft) })}>
                    <WandSparkles className="size-3" /> 自动生成
                  </button>
                </span>
                <Textarea value={draft.prompt} onChange={(event) => patchDraft({ prompt: event.target.value })} rows={3} placeholder="留空时由身份、外貌与性格自动拼装人物描述。" className="text-[12px] leading-5" />
              </label>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-white/[0.018] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--muted-strong)]"><ImageIcon className="size-3.5 text-sky-300" /> 参考图素材（来自素材库）</span>
                <span className="text-[10px] text-[var(--subtle)]">已选 {draft.assetIds.length}/8 · 点击星标设为主参考图 · <Link href="/assets" className="text-[var(--accent)] hover:underline">去素材库上传</Link></span>
              </div>
              {assets.length ? (
                <div className="mt-3 grid max-h-56 grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-5 md:grid-cols-6">
                  {assets.map((asset) => {
                    const selected = draft.assetIds.includes(asset.id);
                    const cover = draft.coverAssetId === asset.id;
                    return (
                      <div key={asset.id} className={cn("relative overflow-hidden rounded-xl border transition", selected ? "border-[var(--accent)]/50 ring-1 ring-[var(--accent)]/15" : "border-white/[0.08]")}>
                        <button type="button" onClick={() => toggleAsset(asset.id)} className="block w-full text-left" title={asset.name}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={asset.thumbnailUrl || asset.url} alt={asset.name} className="aspect-square w-full object-cover" />
                          <div className="truncate bg-black/35 px-1.5 py-1 text-[9.5px] text-[var(--muted)]">{asset.name}</div>
                          {selected ? <span className="absolute right-1 top-1 grid size-4 place-items-center rounded-full bg-[var(--accent)] text-black"><Check className="size-2.5" /></span> : null}
                        </button>
                        {selected ? (
                          <button type="button" onClick={() => patchDraft({ coverAssetId: draft.coverAssetId === asset.id ? null : asset.id })} className={cn("absolute left-1 top-1 grid size-4 place-items-center rounded-full", cover ? "bg-amber-300 text-black" : "bg-black/60 text-white/70 hover:text-white")} title={cover ? "主参考图" : "设为主参考图"}>
                            <Star className="size-2.5" fill={cover ? "currentColor" : "none"} />
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-2 text-[11px] leading-5 text-[var(--subtle)]">素材库还没有图片。请先到 <Link href="/assets" className="text-[var(--accent)] hover:underline">资产库</Link> 上传人物参考图，再回来引用。</p>
              )}
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-white/[0.018] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--muted-strong)]"><Link2 className="size-3.5 text-violet-300" /> 人物关系</span>
                <Button variant="ghost" size="sm" className="h-7 px-2 text-[10.5px]" onClick={addRelation}><Plus className="size-3" /> 添加关系</Button>
              </div>
              {draft.relations.length ? (
                <div className="mt-2 space-y-2">
                  {draft.relations.map((relation, index) => (
                    <div key={index} className="grid gap-2 sm:grid-cols-[150px_130px_minmax(0,1fr)_32px]">
                      <Select value={relation.targetCharacterId || ""} onChange={(event) => updateRelation(index, { targetCharacterId: event.target.value || null })} className="h-9 px-2 text-[12px]">
                        <option value="">选择人物</option>
                        {targetCandidates.map((character) => <option key={character.id} value={character.id}>{character.name}</option>)}
                      </Select>
                      <Select value={relation.type} onChange={(event) => updateRelation(index, { type: event.target.value })} className="h-9 px-2 text-[12px]">
                        {RELATION_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                        {!RELATION_TYPES.includes(relation.type) && relation.type ? <option value={relation.type}>{relation.type}</option> : null}
                      </Select>
                      <Input value={relation.description} onChange={(event) => updateRelation(index, { description: event.target.value })} placeholder="关系说明：彼此信任、互相试探…" className="h-9 text-[12px]" />
                      <button type="button" className="grid size-9 place-items-center rounded-lg text-red-300/70 hover:bg-red-500/10 hover:text-red-200" onClick={() => setDraft((current) => ({ ...current, relations: current.relations.filter((_, i) => i !== index) }))} aria-label="移除关系">
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-2 text-[11px] leading-5 text-[var(--subtle)]">还没有人物关系。关系会随视频生成提示词注入；镜头内的具体位置与朝向请在白模设计中安排。</p>
              )}
            </div>

            <label className="block space-y-1.5">
              <span className="text-[11px] font-semibold text-[var(--muted-strong)]">备注</span>
              <Textarea value={draft.notes} onChange={(event) => patchDraft({ notes: event.target.value })} rows={2} placeholder="选角、表演或连续性注意事项" className="min-h-[60px] text-[12px]" />
            </label>

            {formError ? <div className="rounded-xl border border-red-400/25 bg-red-500/[0.07] px-3.5 py-2.5 text-[12px] text-red-200">{formError}</div> : null}
            <div className="flex flex-wrap justify-end gap-2 border-t border-white/[0.07] pt-4">
              <Button variant="ghost" onClick={() => setOpen(false)} disabled={saving}>取消</Button>
              <Button variant="secondary" onClick={() => patchDraft({ prompt: autoCharacterPrompt(draft) })}><Sparkles className="size-3.5" /> 生成提示词</Button>
              <Button onClick={() => void saveCharacter()} disabled={saving}>
                {saving ? <LoaderCircle className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} 保存人物
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
