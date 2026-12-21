import { NODE_DEFAULT_CONFIG } from "./node-defaults";
import type { ProviderModel, WorkflowEdge, WorkflowGraph, WorkflowNode } from "./types";
import { modelSupportsVideo } from "./types";
import {
  buildStoryboardShotPrompt,
  type StoryboardShot
} from "./storyboard";
import type { CharacterPromptInput, WhiteModelDto } from "./character";

export type StoryboardVideoTarget = {
  providerId: string;
  providerName: string;
  model: string;
  modelName: string;
  aspectRatio: string;
  resolution: string;
};

export type StoryboardWorkflowProvider = {
  id: string;
  name: string;
  isDefault?: boolean;
  models: Array<Pick<ProviderModel, "id" | "name" | "mode" | "recommended" | "defaultDuration" | "aspectRatio" | "resolution">>;
};

/**
 * Pick a concrete video provider/model from the assistant catalogue. Default
 * provider and recommended video model win; when none exists we still build
 * structurally valid placeholder nodes that the user can configure in Studio.
 */
export function chooseStoryboardVideoTarget(
  providers: StoryboardWorkflowProvider[]
): StoryboardVideoTarget | null {
  const ordered = [...providers].sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
  for (const provider of ordered) {
    const models = (provider.models || []).filter((model) => modelSupportsVideo(model.mode));
    if (!models.length) continue;
    const model = models.find((item) => item.recommended) || models[0];
    return {
      providerId: provider.id,
      providerName: provider.name,
      model: model.id,
      modelName: model.name,
      aspectRatio: model.aspectRatio || "16:9",
      resolution: model.resolution || "720p"
    };
  }
  return null;
}

function cloneConfig(value: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function shortLabel(text: string, max = 18): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

export type BuildStoryboardWorkflowResult = {
  graph: WorkflowGraph;
  shots: StoryboardShot[];
  videoNodeIds: string[];
  warnings: string[];
};

/**
 * Convert a storyboard into a runnable-looking DAG without an LLM:
 * one video node per shot → an explicit-clip edit timeline → final output.
 * Shot order is preserved in both edges and explicit `sourceIndex` clips.
 */
export function buildStoryboardWorkflow(input: {
  title: string;
  shots: StoryboardShot[];
  characters: CharacterPromptInput[];
  whiteModels: WhiteModelDto[];
  target: StoryboardVideoTarget | null;
}): BuildStoryboardWorkflowResult {
  const warnings: string[] = [];
  const shots = input.shots.map((shot) => {
    const whiteModel = shot.whiteModelId
      ? input.whiteModels.find((model) => model.id === shot.whiteModelId) || null
      : null;
    return {
      ...shot,
      prompt: buildStoryboardShotPrompt(shot, input.characters, whiteModel)
    };
  });
  const target = input.target;
  const nodes: WorkflowNode[] = [];
  const edges: WorkflowEdge[] = [];
  const videoNodeIds: string[] = [];
  const shotEditNodeIds: string[] = [];
  const rowHeight = 218;
  const editY = shots.length > 1 ? Math.max(120, ((shots.length - 1) * rowHeight) / 2) : 140;

  shots.forEach((shot, index) => {
    const promptNodeId = `sb-prompt-${String(index + 1).padStart(2, "0")}`;
    const videoNodeId = `sb-video-${String(index + 1).padStart(2, "0")}`;
    const shotEditNodeId = `sb-shot-edit-${String(index + 1).padStart(2, "0")}`;
    videoNodeIds.push(videoNodeId);
    shotEditNodeIds.push(shotEditNodeId);
    const characterIds = Array.from(
      new Set([
        ...shot.characterIds,
        ...(input.whiteModels.find((model) => model.id === shot.whiteModelId)?.layout.placements.map((placement) => placement.characterId) || [])
      ])
    );
    const baseConfig = cloneConfig(NODE_DEFAULT_CONFIG.video as Record<string, unknown>);
    nodes.push({
      id: promptNodeId,
      type: "prompt",
      position: { x: 40, y: 120 + index * rowHeight },
      data: {
        label: `Shot ${shot.shotNumber || String(index + 1).padStart(2, "0")} Prompt`,
        config: { text: shot.prompt }
      }
    });
    nodes.push({
      id: videoNodeId,
      type: "video",
      position: { x: 390, y: 120 + index * rowHeight },
      data: {
        label: `镜头 ${shot.shotNumber || String(index + 1).padStart(2, "0")} · ${shortLabel(shot.title || shot.description || "未命名镜头")}`,
        config: {
          ...baseConfig,
          providerId: target?.providerId || "",
          model: target?.model || "",
          prompt: shot.prompt,
          duration: shot.durationSeconds > 0 ? Math.max(1, Math.min(60, shot.durationSeconds)) : 5,
          aspectRatio: target?.aspectRatio || "16:9",
          resolution: target?.resolution || "720p",
          count: 1,
          cameraDescription: shot.cameraMove || "",
          characterIds,
          whiteModelId: shot.whiteModelId || "",
          referenceSource: "auto",
          storyboardShotId: shot.id,
          storyboardShotNumber: shot.shotNumber
        }
      }
    });
    edges.push({
      id: `sb-edge-prompt-${String(index + 1).padStart(2, "0")}-video`,
      source: promptNodeId,
      sourceHandle: "text",
      target: videoNodeId,
      targetHandle: "prompt"
    });
    const shotEditConfig = cloneConfig(NODE_DEFAULT_CONFIG.edit as Record<string, unknown>);
    nodes.push({ id: shotEditNodeId, type: "edit", position: { x: 740, y: 120 + index * rowHeight }, data: { label: `Shot ${shot.shotNumber || String(index + 1).padStart(2, "0")} Edit`, config: { ...shotEditConfig, clips: [{ id: `sb-shot-clip-${String(index + 1).padStart(2, "0")}`, sourceIndex: 0, trimStart: 0, speed: 1, volume: 1, muted: false }] } } });
    edges.push({ id: `sb-edge-video-${String(index + 1).padStart(2, "0")}-shot-edit`, source: videoNodeId, sourceHandle: "video", target: shotEditNodeId, targetHandle: "video" });
  });

  const editConfig = cloneConfig(NODE_DEFAULT_CONFIG.edit as Record<string, unknown>);
  const wantsFade = shots.some((shot) => /淡|叠|fade/i.test(shot.transition || ""));
  if (shots.length) {
    nodes.push({
      id: "sb-edit",
      type: "edit",
      position: { x: 1090, y: editY },
      data: {
        label: "分镜成片 · 剪辑",
        config: {
          ...editConfig,
          transition: wantsFade ? "fade" : "cut",
          transitionDuration: 0.4,
          audioMode: "concat",
          normalizeAudio: true,
          clips: shots.map((shot, index) => ({
            id: `sb-clip-${String(index + 1).padStart(2, "0")}`,
            sourceIndex: index,
            trimStart: 0,
            speed: 1,
            volume: 1,
            muted: false
          }))
        }
      }
    });
    nodes.push({
      id: "sb-output",
      type: "output",
      position: { x: 1440, y: editY + 20 },
      data: {
        label: "成片输出",
        config: { filename: "storyboard-final" }
      }
    });
    shots.forEach((shot, index) => {
      edges.push({
        id: `sb-edge-video-${String(index + 1).padStart(2, "0")}-edit`,
        source: shotEditNodeIds[index],
        sourceHandle: "video",
        target: "sb-edit",
        targetHandle: "video"
      });
    });
    edges.push({
      id: "sb-edge-edit-output",
      source: "sb-edit",
      sourceHandle: "video",
      target: "sb-output",
      targetHandle: "video"
    });
  }

  if (!shots.length) warnings.push("分镜表没有镜头，无法生成视频节点。");
  if (!target) warnings.push("尚未配置可用的视频模型：已创建占位视频节点，请到模型配置中添加视频模型后在节点里选择。");
  if (target) {
    warnings.push(`已自动选择视频模型：${target.providerName} / ${target.modelName}（可在各镜头节点中修改）。`);
  }
  if (shots.length > 40) {
    warnings.push(`本次共 ${shots.length} 个镜头，将生成 ${shots.length * 3 + 2} 个节点与 ${shots.length * 2 + 1} 条边；接近画布上限时建议分场生成。`);
  }
  const preparedShots = shots.map((shot, index) => ({
    ...shot,
    videoNodeId: videoNodeIds[index] || ""
  }));
  return { graph: { nodes, edges }, shots: preparedShots, videoNodeIds, warnings };
}
