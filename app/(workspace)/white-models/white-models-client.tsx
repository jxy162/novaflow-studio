"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Camera,
  Check,
  Image as ImageIcon,
  LoaderCircle,
  Move,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Star,
  Trash2,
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
  WHITE_MODEL_CAMERA_ANGLES,
  WHITE_MODEL_POSES,
  WHITE_MODEL_SHOT_SIZES,
  buildCharacterPromptBlock,
  createDefaultWhiteModelLayout,
  describeCamera,
  describePlacement,
  describeRelativePositions,
  placementDepth,
  type CharacterDto,
  type WhiteModelDto,
  type WhiteModelLayout,
  type WhiteModelPlacement
} from "@/lib/character";

type ImageAsset = { id: string; name: string; url: string; thumbnailUrl: string | null };

type WhiteDraft = {
  name: string;
  description: string;
  prompt: string;
  notes: string;
  referenceAssetIds: string[];
  coverAssetId: string | null;
  layout: WhiteModelLayout;
};

function emptyDraft(): WhiteDraft {
  return {
    name: "",
    description: "",
    prompt: "白模预演风格：统一灰白黏土材质、无五官细节的人台，保留角色体型、服装轮廓、姿态与站位关系，便于视频模型识别构图与人物位置。",
    notes: "",
    referenceAssetIds: [],
    coverAssetId: null,
    layout: createDefaultWhiteModelLayout()
  };
}

function draftFromModel(model: WhiteModelDto): WhiteDraft {
  return {
    name: model.name,
    description: model.description,
    prompt: model.prompt,
    notes: model.notes,
    referenceAssetIds: model.referenceAssetIds,
    coverAssetId: model.coverAssetId,
    layout: JSON.parse(JSON.stringify(model.layout)) as WhiteModelLayout
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round(value: number, digits = 1): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function WhiteModelsClient({
  initialWhiteModels,
  characters,
  assets
}: {
  initialWhiteModels: WhiteModelDto[];
  characters: CharacterDto[];
  assets: ImageAsset[];
}) {
  const [whiteModels, setWhiteModels] = useState(initialWhiteModels);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<WhiteDraft>(emptyDraft);
  const [selectedPlacementId, setSelectedPlacementId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ kind: "placement" | "camera"; id?: string } | null>(null);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return whiteModels;
    return whiteModels.filter(
      (model) =>
        model.name.toLowerCase().includes(needle) ||
        model.description.toLowerCase().includes(needle) ||
        model.layout.placements.some((placement) => placement.characterName.toLowerCase().includes(needle))
    );
  }, [search, whiteModels]);

  const characterById = useMemo(() => new Map(characters.map((character) => [character.id, character])), [characters]);
  const placedIds = new Set(draft.layout.placements.map((placement) => placement.characterId));
  const availableCharacters = characters.filter((character) => !placedIds.has(character.id));
  const selectedPlacement = draft.layout.placements.find((placement) => placement.id === selectedPlacementId) || null;
  const placedCharacters = draft.layout.placements
    .map((placement) => characterById.get(placement.characterId))
    .filter((character): character is CharacterDto => Boolean(character));

  function patchDraft(patch: Partial<WhiteDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setFormError(null);
  }

  function patchLayout(updater: (layout: WhiteModelLayout) => WhiteModelLayout) {
    setDraft((current) => ({ ...current, layout: updater(current.layout) }));
    setFormError(null);
  }

  function openCreate() {
    setEditingId(null);
    setDraft(emptyDraft());
    setSelectedPlacementId(null);
    setFormError(null);
    setOpen(true);
  }

  function openEdit(model: WhiteModelDto) {
    setEditingId(model.id);
    setDraft(draftFromModel(model));
    setSelectedPlacementId(model.layout.placements[0]?.id || null);
    setFormError(null);
    setOpen(true);
  }

  function addPlacement(character: CharacterDto) {
    if (draft.layout.placements.some((placement) => placement.characterId === character.id)) return;
    if (draft.layout.placements.length >= 12) {
      toast.info("单张白模最多安排 12 位人物");
      return;
    }
    const index = draft.layout.placements.length;
    const x = index % 2 === 0 ? 30 : 70;
    const y = 46 + Math.floor(index / 2) * 14;
    const placement: WhiteModelPlacement = {
      id: `pl-${Date.now().toString(36)}-${index}`,
      characterId: character.id,
      characterName: character.name,
      x: clamp(x + (index % 3) * 4, 10, 90),
      y: clamp(y, 20, 90),
      facing: index % 2 === 0 ? 90 : 270,
      pose: "站立",
      note: ""
    };
    patchLayout((layout) => ({ ...layout, placements: [...layout.placements, placement] }));
    setSelectedPlacementId(placement.id);
  }

  function updatePlacement(id: string, patch: Partial<WhiteModelPlacement>) {
    patchLayout((layout) => ({
      ...layout,
      placements: layout.placements.map((placement) => (placement.id === id ? { ...placement, ...patch } : placement))
    }));
  }

  function removePlacement(id: string) {
    patchLayout((layout) => ({ ...layout, placements: layout.placements.filter((placement) => placement.id !== id) }));
    if (selectedPlacementId === id) setSelectedPlacementId(null);
  }

  function updateCamera(patch: Partial<WhiteModelLayout["camera"]>) {
    patchLayout((layout) => ({ ...layout, camera: { ...layout.camera, ...patch } }));
  }

  function stagePoint(event: React.PointerEvent<SVGSVGElement>): { x: number; y: number } {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: clamp(((event.clientX - rect.left) / rect.width) * 100, 0, 100),
      y: clamp(((event.clientY - rect.top) / rect.height) * 100, 0, 100)
    };
  }

  function onStagePointerMove(event: React.PointerEvent<SVGSVGElement>) {
    if (!drag) return;
    const point = stagePoint(event);
    if (drag.kind === "placement" && drag.id) {
      updatePlacement(drag.id, { x: round(point.x), y: round(point.y) });
    } else if (drag.kind === "camera") {
      updateCamera({ x: round(point.x), y: round(point.y) });
    }
  }

  function startDrag(event: React.PointerEvent<SVGGElement>, target: { kind: "placement" | "camera"; id?: string }) {
    event.stopPropagation();
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    setDrag(target);
    if (target.kind === "placement" && target.id) setSelectedPlacementId(target.id);
  }

  function toggleReferenceAsset(assetId: string) {
    setDraft((current) => {
      const selected = current.referenceAssetIds.includes(assetId);
      if (selected) {
        const referenceAssetIds = current.referenceAssetIds.filter((id) => id !== assetId);
        return {
          ...current,
          referenceAssetIds,
          coverAssetId: current.coverAssetId === assetId ? referenceAssetIds[0] || null : current.coverAssetId
        };
      }
      if (current.referenceAssetIds.length >= 6) {
        toast.info("每张白模最多引用 6 张参考图");
        return current;
      }
      const referenceAssetIds = [...current.referenceAssetIds, assetId];
      return { ...current, referenceAssetIds, coverAssetId: current.coverAssetId || assetId };
    });
  }

  async function saveWhiteModel() {
    if (!draft.name.trim()) {
      setFormError("请填写白模名称");
      return;
    }
    if (!draft.layout.placements.length && !draft.description.trim()) {
      setFormError("请至少安排一位人物站位，或填写场景/构图描述");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const response = await fetch(editingId ? `/api/white-models/${editingId}` : "/api/white-models", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: draft.name.trim(),
          description: draft.description.trim(),
          prompt: draft.prompt.trim(),
          notes: draft.notes.trim(),
          referenceAssetIds: draft.referenceAssetIds,
          coverAssetId: draft.coverAssetId,
          layout: draft.layout
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "保存失败");
      const saved = data.whiteModel as WhiteModelDto;
      setWhiteModels((current) => (editingId ? current.map((item) => (item.id === saved.id ? saved : item)) : [saved, ...current]));
      toast.success(editingId ? "白模设计已更新" : "白模设计已创建");
      setOpen(false);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function deleteWhiteModel(model: WhiteModelDto) {
    if (!window.confirm(`删除白模设计「${model.name}」？分镜与工作流中的该白模引用会被解除。`)) return;
    setDeletingId(model.id);
    try {
      const response = await fetch(`/api/white-models/${model.id}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "删除失败");
      setWhiteModels((current) => current.filter((item) => item.id !== model.id));
      toast.success("白模设计已删除");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "删除失败");
    } finally {
      setDeletingId(null);
    }
  }

  const promptPreview = useMemo(
    () => buildCharacterPromptBlock({ characters: placedCharacters, whiteModel: draft }),
    [draft, placedCharacters]
  );
  const relatives = useMemo(
    () => describeRelativePositions(draft.layout.placements, draft.layout),
    [draft.layout]
  );
  const camera = draft.layout.camera;
  const cameraX = camera.x;
  const cameraY = camera.y * 0.6667;
  const rotationRad = (camera.rotation * Math.PI) / 180;
  const halfFov = (camera.fov * Math.PI) / 360;
  const wedgeLength = 62;
  const wedge = {
    x1: cameraX + Math.sin(rotationRad - halfFov) * wedgeLength,
    y1: cameraY - Math.cos(rotationRad - halfFov) * wedgeLength * 0.6667,
    x2: cameraX + Math.sin(rotationRad + halfFov) * wedgeLength,
    y2: cameraY - Math.cos(rotationRad + halfFov) * wedgeLength * 0.6667
  };

  return (
    <div className="mx-auto w-full max-w-[1480px] space-y-6 px-5 py-7 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-sky-300">
            <WandSparkles className="size-3.5" /> White-model blocking
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">白模设计</h1>
          <p className="mt-1.5 max-w-3xl text-[13px] leading-6 text-[var(--muted)]">
            用俯视舞台安排人物站位、朝向、姿态、景深与机位，自动推导「谁在谁左边、相距多远、面向哪里」。选用的白模与人物定义会一起注入视频生成节点，帮助模型确认人物关系与空间构图；也可从素材库引用白模参考图。
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" asChild><Link href="/characters"><UsersRound className="size-4" /> 人物定义</Link></Button>
          <Button onClick={openCreate}><Plus className="size-4" /> 新建白模</Button>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <div className="panel flex items-center gap-3 rounded-2xl px-4 py-3.5">
          <div className="grid size-9 place-items-center rounded-xl bg-sky-400/[0.08] text-sky-300"><Move className="size-4" /></div>
          <div><div className="text-[13px] font-semibold">俯视摆位 · 拖拽人物</div><div className="text-[11px] text-[var(--subtle)]">位置、朝向与景深自动转为自然语言空间关系</div></div>
        </div>
        <div className="panel flex items-center gap-3 rounded-2xl px-4 py-3.5">
          <div className="grid size-9 place-items-center rounded-xl bg-[var(--accent)]/[0.09] text-[var(--accent)]"><Camera className="size-4" /></div>
          <div><div className="text-[13px] font-semibold">机位与视场角</div><div className="text-[11px] text-[var(--subtle)]">景别、机位角度、FOV 与取景方向随提示词注入</div></div>
        </div>
        <div className="panel flex items-center gap-3 rounded-2xl px-4 py-3.5">
          <div className="grid size-9 place-items-center rounded-xl bg-violet-400/[0.08] text-violet-300"><ImageIcon className="size-4" /></div>
          <div><div className="text-[13px] font-semibold">白模参考图 · 素材库</div><div className="text-[11px] text-[var(--subtle)]">可选引用白模渲染图；生成节点可将它作为唯一参考图</div></div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-80">
          <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--subtle)]" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索白模名称、场景或人物..." className="pl-9" />
        </div>
        <div className="text-[11px] text-[var(--subtle)]">白模设计描述的是构图与站位关系，不会替代人物定义中的外貌细节</div>
      </div>

      {filtered.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {filtered.map((model) => {
            const placed = model.layout.placements.map((placement) => ({ ...placement, character: characterById.get(placement.characterId) }));
            const cover = model.coverThumbnailUrl || model.coverUrl;
            return (
              <div key={model.id} className="panel group overflow-hidden rounded-2xl transition hover:border-white/[0.15]">
                <div className="relative h-40 overflow-hidden border-b border-white/[0.055] bg-gradient-to-br from-[#11171f] to-[#0a0d12]">
                  {cover ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={cover} alt={model.name} className="h-full w-full object-cover opacity-80 transition duration-500 group-hover:scale-[1.03] group-hover:opacity-100" />
                  ) : (
                    <>
                      <div className="absolute inset-0 opacity-40" style={{ backgroundImage: "linear-gradient(rgba(255,255,255,.07) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.07) 1px, transparent 1px)", backgroundSize: "24px 24px" }} />
                      <div className="absolute left-1/2 top-1/2 h-1 w-24 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-r from-transparent via-white/10 to-transparent" />
                      {placed.map((placement) => (
                        <span
                          key={placement.id}
                          className="absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full text-[9px] font-bold text-black shadow-lg"
                          style={{ left: `${placement.x}%`, top: `${placement.y}%`, backgroundColor: placement.character?.color || "#94a3b8" }}
                          title={placement.character?.name || placement.characterName}
                        >
                          {(placement.character?.name || placement.characterName || "?").slice(0, 1)}
                        </span>
                      ))}
                      <div className="absolute bottom-2 left-1/2 grid size-5 -translate-x-1/2 place-items-center rounded-full border border-sky-300/50 bg-sky-500/20 text-sky-200"><Camera className="size-2.5" /></div>
                    </>
                  )}
                  <div className="absolute left-3 top-3"><Badge className="border-sky-400/20 bg-black/40 text-sky-200">{model.layout.camera.shotSize} · {model.layout.camera.cameraAngle}</Badge></div>
                  <div className="absolute right-3 top-3 rounded-md bg-black/45 px-2 py-1 text-[10px] text-white/70">{model.layout.placements.length} 人站位</div>
                </div>
                <div className="p-4">
                  <h2 className="truncate text-[15px] font-semibold">{model.name}</h2>
                  <p className="mt-1.5 line-clamp-2 min-h-10 text-[12px] leading-5 text-[var(--muted)]">
                    {model.description || "俯视白模站位设计。"}
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-1">
                    {model.layout.placements.slice(0, 5).map((placement) => (
                      <span key={placement.id} className="rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-[var(--muted)]">
                        {placement.characterName || characterById.get(placement.characterId)?.name || "人物"} · {placementDepth(placement)}
                      </span>
                    ))}
                  </div>
                  <div className="mt-3 flex items-center gap-1 border-t border-white/[0.055] pt-2.5">
                    <Button variant="ghost" size="sm" onClick={() => openEdit(model)}><Pencil className="size-3.5" /> 编辑设计</Button>
                    <span className="ml-auto text-[10px] text-[var(--subtle)]">{model.referenceAssetIds.length ? `${model.referenceAssetIds.length} 张参考图` : "无参考图"} · {formatDate(model.updatedAt)}</span>
                    <Button variant="ghost" size="sm" className="text-red-300/70 hover:text-red-200" onClick={() => deleteWhiteModel(model)} disabled={deletingId === model.id}>
                      {deletingId === model.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="panel grid place-items-center rounded-2xl px-6 py-16 text-center">
          <div className="grid size-14 place-items-center rounded-2xl border border-sky-400/20 bg-sky-400/[0.06] text-sky-300"><WandSparkles className="size-6" /></div>
          <h2 className="mt-4 text-lg font-semibold">{search ? "没有匹配的白模设计" : "还没有白模设计"}</h2>
          <p className="mt-2 max-w-md text-[13px] leading-6 text-[var(--muted)]">
            {search ? "换一个关键词，或清空搜索。" : "新建一张白模设计，把人物定义里的角色拖到俯视舞台上，设置朝向、姿态和机位，即可得到可复用的站位与关系提示词。"}
          </p>
          {!search ? <Button className="mt-5" onClick={openCreate}><Plus className="size-4" /> 创建第一张白模</Button> : null}
        </div>
      )}

      <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
        <DialogContent className="max-w-[1240px]">
          <DialogTitle>{editingId ? "编辑白模设计" : "新建白模设计"}</DialogTitle>
          <DialogDescription>拖动舞台中的人物调整位置；拖动相机图标调整机位。右侧修改朝向、姿态、机位与参考图，下方实时预览将注入视频生成的提示词。</DialogDescription>
          <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,0.9fr)]">
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-[1fr_1.3fr]">
                <label className="space-y-1.5">
                  <span className="text-[11px] font-semibold text-[var(--muted-strong)]">白模名称 *</span>
                  <Input value={draft.name} onChange={(event) => patchDraft({ name: event.target.value })} placeholder="例如：天台对峙" autoFocus />
                </label>
                <label className="space-y-1.5">
                  <span className="text-[11px] font-semibold text-[var(--muted-strong)]">场景 / 构图描述</span>
                  <Input value={draft.description} onChange={(event) => patchDraft({ description: event.target.value })} placeholder="雨夜天台，两人隔着一盏旧灯对峙" />
                </label>
              </div>

              <div className="overflow-hidden rounded-2xl border border-white/[0.09] bg-[#0b0f14]">
                <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-2 text-[10.5px] text-[var(--muted)]">
                  <span className="inline-flex items-center gap-1.5"><Move className="size-3.5 text-sky-300" /> 俯视站位舞台 · {draft.layout.stage.widthMeters}m × {draft.layout.stage.depthMeters}m</span>
                  <span>拖拽人物/相机 · 画面上方为后景，下方为前景</span>
                </div>
                <svg
                  viewBox="0 0 100 66.67"
                  className="block w-full cursor-default touch-none select-none bg-[radial-gradient(circle_at_50%_25%,rgba(56,189,248,.08),transparent_62%)]"
                  onPointerMove={onStagePointerMove}
                  onPointerUp={() => setDrag(null)}
                  onPointerCancel={() => setDrag(null)}
                  onPointerDown={(event) => { if (event.target === event.currentTarget) setSelectedPlacementId(null); }}
                >
                  <defs>
                    <pattern id="wm-grid" width="10" height="6.667" patternUnits="userSpaceOnUse">
                      <path d="M 10 0 L 0 0 0 6.667" fill="none" stroke="rgba(255,255,255,.055)" strokeWidth="0.2" />
                    </pattern>
                  </defs>
                  <rect x="0" y="0" width="100" height="66.67" fill="url(#wm-grid)" />
                  {[0, 1, 2].map((band) => (
                    <g key={band}>
                      <line x1="0" x2="100" y1={22.22 * band + 22.22} y2={22.22 * band + 22.22} stroke="rgba(255,255,255,.08)" strokeDasharray="1.2 1.6" strokeWidth="0.25" />
                      <text x="2" y={22.22 * band + 7} fontSize="2.5" fill="rgba(255,255,255,.28)">{["后景", "中景", "前景"][band]}</text>
                    </g>
                  ))}
                  <path d={`M ${cameraX} ${cameraY} L ${wedge.x1} ${wedge.y1} L ${wedge.x2} ${wedge.y2} Z`} fill="rgba(56,189,248,.11)" stroke="rgba(56,189,248,.32)" strokeWidth="0.25" />
                  <g onPointerDown={(event) => startDrag(event, { kind: "camera" })} className="cursor-grab active:cursor-grabbing">
                    <circle cx={cameraX} cy={cameraY} r="3.4" fill="rgba(8,47,73,.92)" stroke="rgba(56,189,248,.9)" strokeWidth="0.35" />
                    <path d={`M ${cameraX} ${cameraY} L ${cameraX + Math.sin(rotationRad) * 3} ${cameraY - Math.cos(rotationRad) * 2.2}`} stroke="rgb(125,211,252)" strokeWidth="0.45" strokeLinecap="round" />
                    <circle cx={cameraX} cy={cameraY} r="1" fill="rgb(186,230,253)" />
                    <text x={cameraX} y={cameraY + 5.4} textAnchor="middle" fontSize="2.2" fill="rgba(125,211,252,.85)">机位</text>
                  </g>
                  {draft.layout.placements.map((placement) => {
                    const character = characterById.get(placement.characterId);
                    const color = character?.color || "#94a3b8";
                    const px = placement.x;
                    const py = placement.y * 0.6667;
                    const facingRad = (placement.facing * Math.PI) / 180;
                    const fx = px + Math.sin(facingRad) * 5;
                    const fy = py - Math.cos(facingRad) * 3.2;
                    const selected = placement.id === selectedPlacementId;
                    return (
                      <g key={placement.id} onPointerDown={(event) => startDrag(event, { kind: "placement", id: placement.id })} className="cursor-grab active:cursor-grabbing">
                        {selected ? <circle cx={px} cy={py} r="5.4" fill="none" stroke={color} strokeOpacity=".35" strokeWidth="0.55" strokeDasharray="1.4 1.1" /> : null}
                        <circle cx={px} cy={py} r="4" fill={`${color}30`} stroke={selected ? color : `${color}bb`} strokeWidth={selected ? "0.55" : "0.35"} />
                        <text x={px} y={py + 1.5} textAnchor="middle" fontSize="3.7" fontWeight="700" fill={color}>{placement.characterName.slice(0, 1) || "?"}</text>
                        <line x1={px + Math.sin(facingRad) * 4.2} y1={py - Math.cos(facingRad) * 2.8} x2={fx} y2={fy} stroke={color} strokeWidth="0.42" strokeLinecap="round" />
                        <circle cx={fx} cy={fy} r="0.65" fill={color} />
                        <text x={px} y={py + 8.2} textAnchor="middle" fontSize="2.7" fill="rgba(255,255,255,.78)">{placement.characterName}</text>
                        <text x={px} y={py + 11} textAnchor="middle" fontSize="2.2" fill="rgba(255,255,255,.4)">{placement.pose} · {placementDepth(placement)}</text>
                      </g>
                    );
                  })}
                  {draft.layout.props.map((prop) => (
                    <g key={prop.id}>
                      <rect x={prop.x - 2.3} y={prop.y * 0.6667 - 2.3} width="4.6" height="4.6" rx="1" fill={`${prop.color}35`} stroke={`${prop.color}cc`} strokeWidth="0.3" />
                      <text x={prop.x} y={prop.y * 0.6667 + 1} textAnchor="middle" fontSize="2" fill={prop.color}>道</text>
                    </g>
                  ))}
                </svg>
              </div>

              <div className="grid gap-3 sm:grid-cols-[1fr_1fr]">
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.018] p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-[var(--muted-strong)]">添加人物站位</span>
                    <Link href="/characters" className="text-[10px] text-[var(--muted)] hover:text-[var(--accent)]">管理人物 ↗</Link>
                  </div>
                  {characters.length ? (
                    availableCharacters.length ? (
                      <div className="flex flex-wrap gap-1.5">
                        {availableCharacters.map((character) => (
                          <button key={character.id} type="button" onClick={() => addPlacement(character)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.025] px-2 py-1 text-[11px] text-[var(--muted)] transition hover:border-[var(--accent)]/30 hover:text-white">
                            <span className="size-1.5 rounded-full" style={{ backgroundColor: character.color }} />
                            {character.name} <Plus className="size-3" />
                          </button>
                        ))}
                      </div>
                    ) : <p className="text-[11px] text-[var(--subtle)]">所有人物都已加入舞台。</p>
                  ) : (
                    <p className="text-[11px] leading-5 text-[var(--subtle)]">还没有人物定义。请先到 <Link href="/characters" className="text-[var(--accent)] hover:underline">人物定义</Link> 创建角色。</p>
                  )}
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.018] p-3">
                  <div className="mb-2 text-[11px] font-semibold text-[var(--muted-strong)]">舞台人物 <span className="font-normal text-[var(--subtle)]">（点击选择 / 拖动调整）</span></div>
                  {draft.layout.placements.length ? (
                    <div className="flex flex-wrap gap-1.5">
                      {draft.layout.placements.map((placement) => (
                        <button key={placement.id} type="button" onClick={() => setSelectedPlacementId(placement.id)} className={cn("inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition", placement.id === selectedPlacementId ? "border-sky-300/40 bg-sky-400/[0.1] text-sky-100" : "border-white/[0.08] bg-white/[0.02] text-[var(--muted)] hover:border-white/20")}>
                          <span className="size-1.5 rounded-full" style={{ backgroundColor: characterById.get(placement.characterId)?.color || "#94a3b8" }} />
                          {placement.characterName}
                        </button>
                      ))}
                    </div>
                  ) : <p className="text-[11px] text-[var(--subtle)]">舞台还是空的，从左侧添加人物。</p>}
                </div>
              </div>
            </div>

            <div className="space-y-3">
              {selectedPlacement ? (
                <div className="rounded-xl border border-sky-400/15 bg-sky-400/[0.035] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-sky-100">选中的站位 · {selectedPlacement.characterName}</span>
                    <button type="button" className="text-[10px] text-red-300/70 hover:text-red-200" onClick={() => removePlacement(selectedPlacement.id)}>移除该站位</button>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    <label className="space-y-1"><span className="text-[10px] text-[var(--subtle)]">X（%）</span><Input type="number" min={0} max={100} step={1} value={selectedPlacement.x} onChange={(event) => updatePlacement(selectedPlacement.id, { x: clamp(Number(event.target.value) || 0, 0, 100) })} className="h-8 px-2 text-[11px]" /></label>
                    <label className="space-y-1"><span className="text-[10px] text-[var(--subtle)]">Y（%）</span><Input type="number" min={0} max={100} step={1} value={selectedPlacement.y} onChange={(event) => updatePlacement(selectedPlacement.id, { y: clamp(Number(event.target.value) || 0, 0, 100) })} className="h-8 px-2 text-[11px]" /></label>
                    <label className="space-y-1"><span className="text-[10px] text-[var(--subtle)]">自动景深</span><div className="flex h-8 items-center rounded-lg border border-white/[0.08] bg-black/20 px-2 text-[11px] text-sky-200">{placementDepth(selectedPlacement)}</div></label>
                  </div>
                  <div className="mt-2 grid grid-cols-[1fr_120px] gap-2">
                    <label className="space-y-1"><span className="text-[10px] text-[var(--subtle)]">朝向 {selectedPlacement.facing}°（0=画面上方，顺时针）</span><input type="range" min={0} max={360} step={5} value={selectedPlacement.facing} onChange={(event) => updatePlacement(selectedPlacement.id, { facing: Number(event.target.value) })} className="w-full accent-sky-300" /></label>
                    <label className="space-y-1"><span className="text-[10px] text-[var(--subtle)]">姿态</span><Select value={selectedPlacement.pose} onChange={(event) => updatePlacement(selectedPlacement.id, { pose: event.target.value })} className="h-8 px-2 text-[11px]">{WHITE_MODEL_POSES.map((pose) => <option key={pose} value={pose}>{pose}</option>)}</Select></label>
                  </div>
                  <label className="mt-2 block space-y-1"><span className="text-[10px] text-[var(--subtle)]">站位注释（动作 / 表情 / 视线）</span><Input value={selectedPlacement.note} onChange={(event) => updatePlacement(selectedPlacement.id, { note: event.target.value })} placeholder="例如：握紧黑伞，注视右侧的周屿" className="h-8 text-[11px]" /></label>
                </div>
              ) : (
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.018] p-3 text-[11px] leading-5 text-[var(--subtle)]">
                  选中舞台中的人物可调整朝向、姿态与站位注释；拖动人物或相机即可改变坐标。未显式指定景深时，按 Y 坐标自动划分为后景 / 中景 / 前景。
                </div>
              )}

              <div className="rounded-xl border border-white/[0.07] bg-white/[0.018] p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--muted-strong)]"><Camera className="size-3.5 text-sky-300" /> 机位设置</span>
                  <button type="button" className="inline-flex items-center gap-1 text-[10px] text-[var(--muted)] hover:text-white" onClick={() => updateCamera({ x: 50, y: 92, rotation: 0, fov: 50 })}><RotateCcw className="size-3" /> 复位</button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1"><span className="text-[10px] text-[var(--subtle)]">景别</span><Select value={camera.shotSize} onChange={(event) => updateCamera({ shotSize: event.target.value as typeof camera.shotSize })} className="h-8 px-2 text-[11px]">{WHITE_MODEL_SHOT_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}</Select></label>
                  <label className="space-y-1"><span className="text-[10px] text-[var(--subtle)]">机位角度</span><Select value={camera.cameraAngle} onChange={(event) => updateCamera({ cameraAngle: event.target.value as typeof camera.cameraAngle })} className="h-8 px-2 text-[11px]">{WHITE_MODEL_CAMERA_ANGLES.map((angle) => <option key={angle} value={angle}>{angle}</option>)}</Select></label>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <label className="space-y-1"><span className="text-[10px] text-[var(--subtle)]">视场角 FOV {Math.round(camera.fov)}°</span><input type="range" min={15} max={100} step={1} value={camera.fov} onChange={(event) => updateCamera({ fov: Number(event.target.value) })} className="w-full accent-sky-300" /></label>
                  <label className="space-y-1"><span className="text-[10px] text-[var(--subtle)]">取景方向 {Math.round(camera.rotation)}°</span><input type="range" min={-180} max={180} step={5} value={camera.rotation} onChange={(event) => updateCamera({ rotation: Number(event.target.value) })} className="w-full accent-sky-300" /></label>
                </div>
                <div className="mt-2 rounded-lg bg-black/20 px-2.5 py-1.5 text-[10.5px] text-[var(--muted)]">{describeCamera(draft.layout)}</div>
              </div>

              <div className="rounded-xl border border-white/[0.07] bg-white/[0.018] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--muted-strong)]"><ImageIcon className="size-3.5 text-violet-300" /> 白模参考图（素材库，可选）</span>
                  <span className="text-[10px] text-[var(--subtle)]">{draft.referenceAssetIds.length}/6</span>
                </div>
                {assets.length ? (
                  <div className="mt-2 grid max-h-36 grid-cols-4 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-6">
                    {assets.map((asset) => {
                      const selected = draft.referenceAssetIds.includes(asset.id);
                      const cover = draft.coverAssetId === asset.id;
                      return (
                        <div key={asset.id} className={cn("relative overflow-hidden rounded-lg border", selected ? "border-[var(--accent)]/50" : "border-white/[0.07]")}>
                          <button type="button" onClick={() => toggleReferenceAsset(asset.id)} className="block w-full" title={asset.name}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={asset.thumbnailUrl || asset.url} alt={asset.name} className="aspect-square w-full object-cover" />
                            {selected ? <span className="absolute right-1 top-1 grid size-3.5 place-items-center rounded-full bg-[var(--accent)] text-black"><Check className="size-2" /></span> : null}
                          </button>
                          {selected ? <button type="button" onClick={() => patchDraft({ coverAssetId: draft.coverAssetId === asset.id ? null : asset.id })} className={cn("absolute left-1 top-1 grid size-3.5 place-items-center rounded-full", cover ? "bg-amber-300 text-black" : "bg-black/65 text-white/70")} title="主参考图"><Star className="size-2" fill={cover ? "currentColor" : "none"} /></button> : null}
                        </div>
                      );
                    })}
                  </div>
                ) : <p className="mt-2 text-[10.5px] leading-5 text-[var(--subtle)]">素材库暂无图片。也可以只靠俯视站位 + 文字提示；若有真实白模渲染图，可到 <Link href="/assets" className="text-[var(--accent)] hover:underline">资产库</Link> 上传后引用。</p>}
                <p className="mt-2 text-[10px] leading-4 text-[var(--subtle)]">白模参考图是「配角」，不会替代人物定义；在视频节点选择「白模参考图」时才会作为唯一参考图发送给模型。</p>
              </div>

              <label className="block space-y-1.5">
                <span className="text-[11px] font-semibold text-[var(--muted-strong)]">白模风格 / 构图补充提示词</span>
                <Textarea value={draft.prompt} onChange={(event) => patchDraft({ prompt: event.target.value })} rows={3} placeholder="白模材质、镜头语言与构图补充；留空则只注入站位与空间关系。" className="min-h-[72px] text-[12px] leading-5" />
              </label>
              <label className="block space-y-1.5">
                <span className="text-[11px] font-semibold text-[var(--muted-strong)]">备注</span>
                <Input value={draft.notes} onChange={(event) => patchDraft({ notes: event.target.value })} placeholder="供团队复用的拍摄说明" className="h-9" />
              </label>
            </div>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.018] p-3">
              <div className="mb-2 text-[11px] font-semibold text-[var(--muted-strong)]">空间关系摘要（自动生成）</div>
              {draft.layout.placements.length ? (
                <div className="space-y-1 text-[11px] leading-5 text-[var(--muted)]">
                  {draft.layout.placements.map((placement) => <div key={placement.id}>• {describePlacement(placement, draft.layout)}</div>)}
                  {relatives.map((relation, index) => <div key={index} className="text-sky-200/70">↔ {relation.text}</div>)}
                </div>
              ) : <p className="text-[11px] text-[var(--subtle)]">添加人物站位后，这里会显示每个人的画面位置、景深、朝向与两两距离关系。</p>}
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.018] p-3">
              <div className="mb-2 text-[11px] font-semibold text-[var(--muted-strong)]">将注入视频生成节点的提示词预览</div>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words font-sans text-[10.5px] leading-[18px] text-[var(--muted)]">
                {promptPreview || "添加人物站位或填写场景/构图、风格提示词后，这里会生成实际注入内容。"}
              </pre>
            </div>
          </div>

          {formError ? <div className="mt-3 rounded-xl border border-red-400/25 bg-red-500/[0.07] px-3.5 py-2.5 text-[12px] text-red-200">{formError}</div> : null}
          <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-white/[0.07] pt-4">
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={saving}>取消</Button>
            <Button onClick={() => void saveWhiteModel()} disabled={saving}>
              {saving ? <LoaderCircle className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} 保存白模设计
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
