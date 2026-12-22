import type { CharacterDto, WhiteModelDto } from "./character";

export function isHappyWan(model: string) {
  return /^happywan(?:-prime)?$/i.test(model.trim());
}

export function continuityPlan(
  config: Record<string, unknown>,
  characters: CharacterDto[],
  model: WhiteModelDto | null,
  connectedId?: string
) {
  const refs = new Map<string, string[]>();
  const missing: string[] = [];
  const add = (id: string | null | undefined, label: string) => {
    if (id) refs.set(id, [...(refs.get(id) || []), label]);
    else missing.push(label);
  };
  const ids = [
    ...(Array.isArray(config.characterIds) ? config.characterIds : []),
    ...(model?.layout.placements.map((p) => p.characterId) ?? [])
  ];
  if (ids.some((id) => !characters.some((c) => c.id === id))) missing.push("失效的人物定义");
  if (connectedId) add(connectedId, "衔接画面，延续场景、光向和动作轴线");
  if (typeof config.sceneReferenceId === "string" && config.sceneReferenceId)
    add(config.sceneReferenceId, "场景陈设和画风");
  if (config.whiteModelId) add(model?.coverAssetId, "本镜白模构图，只参考机位和景深，人物以定妆为准");
  for (const c of characters) add(c.coverAssetId, c.name + "的定妆，仅参考该角色的造型与服装");
  const images = Array.from(refs, ([assetId, labels]) => ({ assetId, label: labels.join("、") }));
  const notes = [
    ...images.map(({ label }, index) => `@Image${index + 1}：${label}`),
    config.sceneDirection && `场景固定条件：${config.sceneDirection}`,
    config.matchIn && `上镜结束：${config.matchIn}`,
    config.matchOut && `下镜开始：${config.matchOut}`,
    "只呈现本镜动作。承接上镜视线和运动方向，给下镜留出动作接点。参考图中无关人物、文字和标记不入画。"
  ];
  return { images, missing, instructions: notes.filter(Boolean).join("\n") };
}
