import { describe, expect, it } from "vitest";
import {
  CameraPrevisStage,
  insertCameraKeyframe,
  parseCameraKeyframes,
  presetKeyframes,
  sampleCameraState,
  type CameraKeyframe
} from "@/components/studio/camera-previs";

const PRESET_IDS = [
  "static",
  "dolly-in",
  "dolly-out",
  "truck-left",
  "truck-right",
  "pedestal-up",
  "pedestal-down",
  "pan-left",
  "pan-right",
  "tilt-up",
  "tilt-down",
  "orbit-left",
  "orbit-right",
  "handheld"
];

describe("camera previs pure helpers", () => {
  it("keeps the public exports and preset semantics compatible", () => {
    // The stage is exported as a React.memo component (object with $$typeof);
    // plain function components remain accepted too.
    const stageType = CameraPrevisStage as unknown as { $$typeof?: symbol };
    expect(typeof CameraPrevisStage === "function" || typeof stageType.$$typeof === "symbol").toBe(true);
    const dolly = presetKeyframes("dolly-in", 5, 10);
    expect(dolly).toHaveLength(2);
    expect(dolly[0]).toMatchObject({ t: 0, position: [0, 1.6, 5.5], target: [0, 1.1, 0], fov: 45 });
    expect(dolly[1].t).toBe(5);
    expect(dolly[1].position[2]).toBeCloseTo(3.3, 6);
    expect(presetKeyframes("static", 4, 5)).toHaveLength(2);
    expect(presetKeyframes("orbit-left", 6, 5)).toHaveLength(5);
    expect(presetKeyframes("handheld", 4, 5)).toHaveLength(5);

    for (const id of PRESET_IDS) {
      const frames = presetKeyframes(id, 4, 6);
      expect(frames.length).toBeGreaterThanOrEqual(2);
      expect(frames[0].t).toBe(0);
      expect(frames[frames.length - 1].t).toBe(4);
      expect(frames.every((frame, index) => index === 0 || frame.t >= frames[index - 1].t)).toBe(true);
      expect(frames.every((frame) => frame.position.length === 3 && frame.target.length === 3)).toBe(true);
      const start = sampleCameraState(frames, 0, 4);
      const end = sampleCameraState(frames, 4, 4);
      expect(start?.position).toEqual(frames[0].position);
      expect(end?.position).toEqual(frames[frames.length - 1].position);
      expect(start?.progress).toBe(0);
      expect(end?.progress).toBe(1);
      expect(Number.isFinite(end?.curveU)).toBe(true);
    }
  });

  it("parses config keyframes: sorts by time, fills defaults, and falls back to the preset", () => {
    const raw = [
      { t: 5, position: [1, 2, 3], target: [0, 1, 0], fov: 50, roll: 0.25 },
      { t: 0, position: [0, 1.6, 5.5], target: [0, 1.1, 0], fov: 45 }
    ];
    const parsed = parseCameraKeyframes(raw, 5, "dolly-in", 5);
    expect(parsed.map((frame) => frame.t)).toEqual([0, 5]);
    expect(parsed[1].position).toEqual([1, 2, 3]);
    expect(parsed[1].fov).toBe(50);
    expect(parsed[1].roll).toBe(0.25);

    const sparse = parseCameraKeyframes([{ t: 5, position: [1, 2, "bad"] }, null, "nope"], 5, "dolly-in", 5);
    // 只有 1 个合法机位 → 回退到预设
    expect(sparse).toEqual(presetKeyframes("dolly-in", 5, 5));

    const missing = parseCameraKeyframes(
      [
        { t: 2, position: [2, 1, 3] },
        { t: 0 }
      ],
      6,
      "dolly-in",
      5
    );
    expect(missing.map((frame) => frame.t)).toEqual([0, 2]);
    expect(missing[0].position).toEqual([0, 1.6, 5.5]);
    expect(missing[0].target).toEqual([0, 1.1, 0]);
    expect(missing[0].fov).toBe(45);
    expect(missing[0].roll).toBe(0);
    expect(missing[1].position).toEqual([2, 1, 3]);
    expect(missing[1].fov).toBe(45);

    expect(parseCameraKeyframes(undefined, 6, "static", 10)).toEqual(presetKeyframes("static", 6, 10));
    expect(parseCameraKeyframes([], 6, "static", 10)).toEqual(presetKeyframes("static", 6, 10));
    expect(parseCameraKeyframes("garbage", 6, "static", 10)).toEqual(presetKeyframes("static", 6, 10));

    // FOV 会被夹在安全范围内，避免机位相机投影异常
    const clamped = parseCameraKeyframes(
      [
        { t: 0, fov: 999 },
        { t: 5, fov: 2 }
      ],
      5,
      "dolly-in",
      5
    );
    expect(clamped[0].fov).toBe(140);
    expect(clamped[1].fov).toBe(10);
  });

  it("samples position, target, fov and roll piecewise along keyframe time", () => {
    const frames: CameraKeyframe[] = [
      { t: 0, position: [0, 2, 6], target: [0, 1, 0], fov: 40, roll: 0 },
      { t: 2, position: [2, 2, 4], target: [1, 1, 0], fov: 50, roll: 0.2 },
      { t: 4, position: [4, 1, 2], target: [2, 1, 0], fov: 60, roll: 0.4 }
    ];

    const start = sampleCameraState(frames, 0, 4)!;
    expect(start.position).toEqual([0, 2, 6]);
    expect(start.segment).toBe(0);
    expect(start.local).toBeCloseTo(0, 6);
    expect(start.curveU).toBe(0);
    expect(start.progress).toBe(0);

    const mid = sampleCameraState(frames, 1, 4)!;
    expect(mid.segment).toBe(0);
    expect(mid.local).toBeCloseTo(0.5, 6);
    expect(mid.position).toEqual([1, 2, 5]);
    expect(mid.target[0]).toBeCloseTo(0.5, 6);
    expect(mid.fov).toBeCloseTo(45, 6);
    expect(mid.roll).toBeCloseTo(0.1, 6);
    expect(mid.curveU).toBeCloseTo(0.25, 6);

    const late = sampleCameraState(frames, 3, 4)!;
    expect(late.segment).toBe(1);
    expect(late.local).toBeCloseTo(0.5, 6);
    expect(late.position).toEqual([3, 1.5, 3]);
    expect(late.curveU).toBeCloseTo(0.75, 6);

    const end = sampleCameraState(frames, 99, 4)!;
    expect(end.progress).toBe(1);
    expect(end.position).toEqual([4, 1, 2]);
    expect(end.curveU).toBe(1);
    expect(sampleCameraState(frames, -3, 4)!.position).toEqual([0, 2, 6]);
    expect(sampleCameraState([frames[0]], 1, 4)).toBeNull();
    expect(sampleCameraState([], 1, 4)).toBeNull();
  });

  it("stretches keyframe timing onto duration and respects relative keyframe gaps", () => {
    const frames: CameraKeyframe[] = [
      { t: 0, position: [0, 1, 5], target: [0, 1, 0], fov: 45 },
      { t: 1, position: [0, 1, 3], target: [0, 1, 0], fov: 45 },
      { t: 5, position: [0, 1, -1], target: [0, 1, 0], fov: 45 }
    ];

    // duration=10 → progress 0.2 对应第二机位（moment=1）
    const atSecondKeyframe = sampleCameraState(frames, 2, 10)!;
    expect(atSecondKeyframe.segment).toBe(0);
    expect(atSecondKeyframe.local).toBeCloseTo(1, 6);
    expect(atSecondKeyframe.curveU).toBeCloseTo(0.5, 6);
    expect(atSecondKeyframe.position[2]).toBeCloseTo(3, 6);

    // progress 0.4 → moment=2，在 1s~5s 区间的 1/4 处
    const inSecondGap = sampleCameraState(frames, 4, 10)!;
    expect(inSecondGap.segment).toBe(1);
    expect(inSecondGap.local).toBeCloseTo(0.25, 6);
    expect(inSecondGap.position[2]).toBeCloseTo(2, 6);

    // 同一个关键帧列表，修改 duration 后动作覆盖整段时长
    expect(sampleCameraState(frames, 5, 10)!.position[2]).toBeCloseTo(1.5, 6);
    expect(sampleCameraState(frames, 10, 10)!.position[2]).toBeCloseTo(-1, 6);
    expect(sampleCameraState(frames, 5, 5)!.position[2]).toBeCloseTo(-1, 6);
  });

  it("insertCameraKeyframe inserts at the playhead or the widest gap without duplicate times", () => {
    const base = presetKeyframes("dolly-in", 5, 10);
    const atPlayhead = insertCameraKeyframe(base, 5, 1.3);
    expect(atPlayhead).toHaveLength(3);
    expect(atPlayhead.map((frame) => frame.t)).toEqual([0, 1.3, 5]);
    expect(atPlayhead[1].position[2]).toBeCloseTo(5.5 - 2.2 * (1.3 / 5), 6);
    expect(atPlayhead[1].target).toEqual([0, 1.1, 0]);
    expect(atPlayhead[1].fov).toBe(45);

    // 播放头正好落在首帧：在最大间隔中点插入
    const fallback = insertCameraKeyframe(base, 5, 0);
    expect(fallback).toHaveLength(3);
    expect(fallback[1].t).toBeCloseTo(2.5, 6);
    expect(fallback[1].position[2]).toBeCloseTo(4.4, 6);

    const orbit = presetKeyframes("orbit-left", 5, 10);
    let grown = insertCameraKeyframe(orbit, 5, 0);
    expect(grown).toHaveLength(6);
    expect(new Set(grown.map((frame) => frame.t)).size).toBe(6);
    for (let i = 0; i < 3; i += 1) grown = insertCameraKeyframe(grown, 5, 0);
    expect(grown).toHaveLength(9);
    expect(new Set(grown.map((frame) => frame.t)).size).toBe(9);
    expect(grown.every((frame, index) => index === 0 || frame.t >= grown[index - 1].t)).toBe(true);

    // 不再继续修改传入数组
    expect(base).toHaveLength(2);
    expect(insertCameraKeyframe([base[0]], 5, 1)).toHaveLength(1);
  });
});
