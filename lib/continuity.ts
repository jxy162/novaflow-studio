import type { CharacterDto, WhiteModelDto } from "./character";

export function isHappyWan(model: string) {
  return /^happywan(?:-prime)?$/i.test(model.trim());
}

export function framePairInstructions(config: Record<string, unknown>) {
  const text = (key: string) => (typeof config[key] === "string" ? config[key].trim() : "");
  const sceneDirection = text("sceneDirection");
  const matchIn = text("matchIn");
  const matchOut = text("matchOut");

  return [
    "静态帧控制：连线图片作为视频请求的 first_frame，指定图片作为 last_frame；按模型接口的首尾帧控制生成。",
    sceneDirection ? `场景与固定条件：${sceneDirection}` : "",
    matchIn ? `承接上镜结束状态：${matchIn}` : "",
    matchOut ? `为下镜保留衔接状态：${matchOut}` : "",
    "首尾帧之间只补足连续、合理的动作。人物外观与服饰遵循人物设定，保持道具数量、左右位置、视线和运动方向稳定。"
  ]
    .filter(Boolean)
    .join("\n");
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
