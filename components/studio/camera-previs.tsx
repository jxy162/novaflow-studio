"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { Camera, Pause, Play, Plus, RotateCcw, Trash2, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

export type CameraKeyframe = {
  t: number;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  roll?: number;
};

const PRESETS = [
  { id: "static", label: "固定机位" },
  { id: "dolly-in", label: "推镜 Dolly In" },
  { id: "dolly-out", label: "拉镜 Dolly Out" },
  { id: "truck-left", label: "左移 Truck Left" },
  { id: "truck-right", label: "右移 Truck Right" },
  { id: "pedestal-up", label: "升镜 Pedestal Up" },
  { id: "pedestal-down", label: "降镜 Pedestal Down" },
  { id: "pan-left", label: "左摇 Pan Left" },
  { id: "pan-right", label: "右摇 Pan Right" },
  { id: "tilt-up", label: "上仰 Tilt Up" },
  { id: "tilt-down", label: "下俯 Tilt Down" },
  { id: "orbit-left", label: "左环绕 Orbit Left" },
  { id: "orbit-right", label: "右环绕 Orbit Right" },
  { id: "handheld", label: "手持 Handheld" }
] as const;

const BASE_POSITION: [number, number, number] = [0, 1.6, 5.5];
const BASE_TARGET: [number, number, number] = [0, 1.1, 0];
// 导演视图默认机位：偏正面的右前方 3/4 视角，能同时装下起始摄影机与整条环绕轨迹。
const EDITOR_POSITION: [number, number, number] = [4.35, 3.85, 9.9];
const EDITOR_TARGET: [number, number, number] = [0.15, 0.85, 0.9];

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function vec(value: unknown, fallback: [number, number, number]): [number, number, number] {
  return Array.isArray(value) && value.length >= 3
    ? ([Number(value[0]) || 0, Number(value[1]) || 0, Number(value[2]) || 0] as [number, number, number])
    : fallback;
}

export function presetKeyframes(preset: string, duration: number, intensity: number): CameraKeyframe[] {
  const amount = Math.max(0, Math.min(10, intensity)) / 10;
  const start = new THREE.Vector3(...BASE_POSITION);
  const target = new THREE.Vector3(...BASE_TARGET);
  const keyframes: CameraKeyframe[] = [];
  const add = (t: number, position: THREE.Vector3, lookAt: THREE.Vector3, fov = 45) => {
    keyframes.push({
      t,
      position: [position.x, position.y, position.z],
      target: [lookAt.x, lookAt.y, lookAt.z],
      fov
    });
  };

  if (preset === "static") {
    add(0, start, target);
    add(duration, start, target);
  } else if (preset === "dolly-in") {
    add(0, start, target);
    add(duration, start.clone().setZ(5.5 - 2.2 * amount), target);
  } else if (preset === "dolly-out") {
    add(0, start.clone().setZ(5.5 - 2.2 * amount), target);
    add(duration, start, target);
  } else if (preset === "truck-left" || preset === "truck-right") {
    const sign = preset === "truck-left" ? 1 : -1;
    add(0, start.clone().setX(1.6 * amount * sign), target);
    add(duration, start.clone().setX(-1.6 * amount * sign), target);
  } else if (preset === "pedestal-up" || preset === "pedestal-down") {
    const sign = preset === "pedestal-up" ? 1 : -1;
    add(0, start.clone().setY(1.6 - 1.0 * amount * sign), target);
    add(duration, start.clone().setY(1.6 + 1.0 * amount * sign), target);
  } else if (preset === "pan-left" || preset === "pan-right") {
    const sign = preset === "pan-left" ? -1 : 1;
    add(0, start, target.clone().setX(-1.2 * amount * sign));
    add(duration, start, target.clone().setX(1.2 * amount * sign));
  } else if (preset === "tilt-up" || preset === "tilt-down") {
    const sign = preset === "tilt-up" ? 1 : -1;
    add(0, start, target.clone().setY(1.1 - 0.7 * amount * sign));
    add(duration, start, target.clone().setY(1.1 + 0.7 * amount * sign));
  } else if (preset === "orbit-left" || preset === "orbit-right") {
    const sign = preset === "orbit-left" ? 1 : -1;
    for (let i = 0; i <= 4; i += 1) {
      const angle = (i / 4) * Math.PI * 0.55 * sign;
      const radius = 5.5;
      add(i / 4 * duration, new THREE.Vector3(Math.sin(angle) * radius, 1.8, Math.cos(angle) * radius), target);
    }
  } else if (preset === "handheld") {
    const offsets = [
      [0, 0, 0],
      [0.06, -0.03, 0.02],
      [-0.04, 0.04, -0.02],
      [0.03, 0.01, 0.01],
      [0, 0, 0]
    ];
    offsets.forEach((offset, index) => {
      add((index / 4) * duration, start.clone().add(new THREE.Vector3(offset[0], offset[1], offset[2]).multiplyScalar(amount * 3)), target, 43);
    });
  } else {
    add(0, start, target);
    add(duration, start.clone().setZ(3.8), target);
  }
  return keyframes;
}

/** 将节点配置里的关键帧解析成稳定、按时间排序的机位；不合法时回退到预设。 */
export function parseCameraKeyframes(raw: unknown, duration: number, preset: string, intensity: number): CameraKeyframe[] {
  const list = Array.isArray(raw) ? raw : [];
  const parsed = list
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
    .map((item, index, valid) => {
      const t = item.t;
      const hasTime = t !== null && t !== undefined && t !== "" && Number.isFinite(Number(t));
      return {
        t: hasTime ? Math.max(0, Number(t)) : (index / Math.max(1, valid.length - 1)) * duration,
        position: vec(item.position, BASE_POSITION),
        target: vec(item.target, BASE_TARGET),
        fov: clamp(Number(item.fov) || 45, 10, 140),
        roll: Number(item.roll) || 0
      };
    })
    .sort((a, b) => a.t - b.t);
  return parsed.length >= 2 ? parsed : presetKeyframes(preset, duration, intensity);
}

export type CameraMotionState = {
  /** 整体播放进度 0..1 */
  progress: number;
  /** 线性插值后的机位坐标（不依赖 Three.js 曲线） */
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  roll: number;
  /** 当前所在的关键帧区间与区间内进度 */
  segment: number;
  local: number;
  /** 映射到 CatmullRom 轨道上的参数，用于让摄影机模型与轨迹严格对齐 */
  curveU: number;
};

/**
 * 纯函数：按时间采样运镜。
 * 关键帧的实际时间会按比例拉伸到 duration（修改时长后动作仍覆盖整段），
 * 因此时间轴与“时长”字段始终一致；位置为相邻机位线性插值，
 * curveU 则用于在 3D 中沿样条轨道定位模型。
 */
export function sampleCameraState(keyframes: CameraKeyframe[], time: number, duration: number): CameraMotionState | null {
  const frames = keyframes;
  if (frames.length < 2) return null;
  const total = Math.max(0.001, duration);
  const progress = clamp(time / total, 0, 1);
  const t0 = frames[0].t;
  const t1 = frames[frames.length - 1].t;
  const span = t1 - t0;
  let segment = frames.length - 2;
  let local = 1;
  if (span > 1e-6) {
    const moment = t0 + progress * span;
    for (let i = 0; i < frames.length - 1; i += 1) {
      const a = frames[i];
      const b = frames[i + 1];
      if (moment <= b.t + 1e-9) {
        segment = i;
        local = b.t > a.t ? clamp((moment - a.t) / (b.t - a.t), 0, 1) : 1;
        break;
      }
    }
  } else {
    const scaled = progress * (frames.length - 1);
    segment = Math.min(frames.length - 2, Math.floor(scaled));
    local = clamp(scaled - segment, 0, 1);
  }
  const a = frames[segment];
  const b = frames[segment + 1];
  // 端点直接取原始值，避免 lerp 的浮点误差让末帧坐标与配置产生 1e-16 级偏差。
  const atStart = local <= 0;
  const atEnd = local >= 1;
  const mix = (from: number, to: number) => (atStart ? from : atEnd ? to : lerp(from, to, local));
  return {
    progress,
    position: [mix(a.position[0], b.position[0]), mix(a.position[1], b.position[1]), mix(a.position[2], b.position[2])],
    target: [mix(a.target[0], b.target[0]), mix(a.target[1], b.target[1]), mix(a.target[2], b.target[2])],
    fov: mix(a.fov, b.fov),
    roll: mix(a.roll || 0, b.roll || 0),
    segment,
    local,
    curveU: (segment + local) / (frames.length - 1)
  };
}

/**
 * 纯函数：在最大时间间隔的中点插入一个关键帧，并沿用该时刻的姿态。
 * 用于“添加关键帧”按钮，不会因为时长或已有关键帧时间分布产生重复时间点。
 */
export function insertCameraKeyframe(keyframes: CameraKeyframe[], duration: number, playhead = 0): CameraKeyframe[] {
  if (keyframes.length < 2) return keyframes;
  const frames = [...keyframes].sort((a, b) => a.t - b.t);
  const total = Math.max(0.5, duration);
  const firstT = frames[0].t;
  const lastT = frames[frames.length - 1].t;
  const span = lastT - firstT;
  const eps = Math.max(0.02, Math.abs(span) * 0.02);
  const at = (time: number) => sampleCameraState(frames, time, total);

  // 播放头落在两个关键帧之间时，直接在该处落点（最符合“在当前位置加机位”的直觉）。
  if (span > eps) {
    const progress = clamp(playhead / total, 0, 1);
    const moment = firstT + progress * span;
    const inGap = moment > firstT + eps && moment < lastT - eps && frames.every((frame) => Math.abs(frame.t - moment) > eps);
    if (inGap) {
      const sample = at(playhead);
      if (sample) {
        return [...frames, { t: moment, position: sample.position, target: sample.target, fov: sample.fov, roll: sample.roll }].sort((a, b) => a.t - b.t);
      }
    }
  }

  // 否则在时间跨度最大的区间中点插入。
  let best = -1;
  let bestGap = 0;
  for (let i = 0; i < frames.length - 1; i += 1) {
    const gap = frames[i + 1].t - frames[i].t;
    if (gap > bestGap) {
      bestGap = gap;
      best = i;
    }
  }
  if (best < 0 || bestGap <= eps) return frames;
  const a = frames[best];
  const b = frames[best + 1];
  const moment = (a.t + b.t) / 2;
  const time = span > eps ? ((moment - firstT) / span) * total : moment;
  const sample = at(time);
  if (!sample) return frames;
  return [...frames, { t: moment, position: sample.position, target: sample.target, fov: sample.fov, roll: sample.roll }].sort((x, y) => x.t - y.t);
}

/* ------------------------------------------------------------------ */
/* 摄影棚场景 —— 全尺寸与 compact 共用同一套 Three.js 构建函数          */
/* ------------------------------------------------------------------ */

const GROUND_Y = 0.1;
const STAGE_RADIUS = 2.86;
const UP = new THREE.Vector3(0, 1, 0);
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();

/** 机位地面投影的落点高度：舞台/地毯上更高，避免地面指示被台面遮住。 */
function groundYAt(x: number, z: number) {
  return Math.hypot(x, z) <= STAGE_RADIUS ? 0.118 : 0.028;
}

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function createCanvasTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx) draw(ctx, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createWoodFloorTexture() {
  return createCanvasTexture(1024, 1024, (ctx, w, h) => {
    const rand = mulberry32(20260217);
    const cols = 20;
    const colW = w / cols;
    ctx.fillStyle = "#2b1c12";
    ctx.fillRect(0, 0, w, h);
    for (let c = 0; c < cols; c += 1) {
      const x = c * colW;
      let y = -Math.floor(rand() * 300);
      while (y < h) {
        const len = 180 + Math.floor(rand() * 320);
        const hue = 25 + rand() * 9;
        const sat = 36 + rand() * 15;
        const light = 27 + rand() * 11;
        ctx.fillStyle = `hsl(${hue.toFixed(1)} ${sat.toFixed(1)}% ${light.toFixed(1)}%)`;
        ctx.fillRect(x, y, colW, len);
        for (let g = 0; g < 22; g += 1) {
          const gx = x + 4 + rand() * (colW - 8);
          ctx.strokeStyle = rand() > 0.48
            ? `rgba(30, 17, 8, ${(0.05 + rand() * 0.09).toFixed(3)})`
            : `rgba(255, 214, 156, ${(0.03 + rand() * 0.06).toFixed(3)})`;
          ctx.lineWidth = 0.6 + rand() * 1.8;
          ctx.beginPath();
          let gy = y + rand() * Math.max(10, len * 0.5);
          ctx.moveTo(gx, gy);
          for (let s = 0; s < 4 && gy < y + len; s += 1) {
            const ny = gy + 14 + rand() * 34;
            ctx.bezierCurveTo(gx + (rand() - 0.5) * 7, gy + 6, gx + (rand() - 0.5) * 6, ny - 6, gx + (rand() - 0.5) * 4, ny);
            gy = ny;
          }
          ctx.stroke();
        }
        ctx.fillStyle = "rgba(14, 9, 5, 0.72)";
        ctx.fillRect(x, y, colW, 3);
        ctx.fillStyle = "rgba(255, 222, 175, 0.07)";
        ctx.fillRect(x, y + 3, colW, 2);
        y += len;
      }
      ctx.fillStyle = "rgba(12, 8, 5, 0.82)";
      ctx.fillRect(x, 0, 2.5, h);
      ctx.fillStyle = "rgba(255, 222, 175, 0.06)";
      ctx.fillRect(x + 2.5, 0, 2, h);
    }
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, "rgba(255, 196, 120, 0.07)");
    grad.addColorStop(0.5, "rgba(0, 0, 0, 0)");
    grad.addColorStop(1, "rgba(0, 0, 0, 0.12)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });
}

function createMonitorTexture() {
  return createCanvasTexture(512, 300, (ctx, w, h) => {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, "#06161d");
    bg.addColorStop(1, "#0d303a");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "rgba(110, 220, 245, 0.12)";
    ctx.lineWidth = 1;
    for (let x = 32; x < w; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 32; y < h; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(160, 235, 250, 0.36)";
    ctx.lineWidth = 2;
    ctx.strokeRect(150, 70, 212, 140);
    ctx.strokeStyle = "rgba(198, 255, 74, 0.9)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 6) {
      const y = 248 + Math.sin(x * 0.035) * 18 + Math.sin(x * 0.11 + 1.3) * 8;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.fillStyle = "#d8f6ff";
    ctx.font = "600 24px 'Segoe UI', Arial, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("CAM A", 22, 28);
    ctx.font = "500 22px 'Segoe UI', Arial, sans-serif";
    ctx.fillStyle = "rgba(210, 246, 255, 0.72)";
    ctx.fillText("4K · 24 FPS", 360, 28);
    ctx.fillStyle = "#ff4358";
    ctx.beginPath();
    ctx.arc(24, 66, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffd9dd";
    ctx.font = "700 22px 'Segoe UI', Arial, sans-serif";
    ctx.fillText("REC", 40, 66);
    ctx.strokeStyle = "rgba(198, 255, 74, 0.85)";
    ctx.lineWidth = 2;
    const cx = 256;
    const cy = 140;
    const corners: [number, number][] = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
    for (const [sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * 30, cy + sy * 14);
      ctx.lineTo(cx + sx * 30, cy + sy * 24);
      ctx.moveTo(cx + sx * 30, cy + sy * 14);
      ctx.lineTo(cx + sx * 20, cy + sy * 14);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(210, 246, 255, 0.55)";
    ctx.font = "500 15px 'Segoe UI', Arial, sans-serif";
    ctx.fillText("NOVAFLOW CINE  ·  LOG3  ·  5600K", 22, 284);
    ctx.strokeStyle = "rgba(160, 235, 250, 0.5)";
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);
  });
}

function createSignTexture() {
  return createCanvasTexture(1024, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "600 90px 'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
    ctx.shadowColor = "rgba(255, 70, 160, 0.95)";
    ctx.shadowBlur = 38;
    ctx.fillStyle = "#ffe1ef";
    ctx.fillText("NOVAFLOW STUDIO", w / 2, h / 2 + 2);
    ctx.shadowBlur = 14;
    ctx.fillText("NOVAFLOW STUDIO", w / 2, h / 2 + 2);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(255, 140, 195, 0.9)";
    ctx.lineWidth = 5;
    roundRectPath(ctx, 22, 34, w - 44, h - 68, 44);
    ctx.stroke();
  });
}

function createClapperTexture() {
  return createCanvasTexture(512, 384, (ctx, w, h) => {
    ctx.fillStyle = "#e9e1cf";
    ctx.fillRect(0, 0, w, h);
    const stripeW = w / 10;
    for (let i = 0; i < 10; i += 1) {
      ctx.fillStyle = i % 2 === 0 ? "#131418" : "#f2ecde";
      ctx.beginPath();
      ctx.moveTo(i * stripeW, 0);
      ctx.lineTo((i + 1) * stripeW, 0);
      ctx.lineTo((i + 1) * stripeW - 28, 84);
      ctx.lineTo(i * stripeW - 28, 84);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = "#131418";
    ctx.fillRect(0, 88, w, 6);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#16171b";
    ctx.font = "800 56px 'Segoe UI', Arial, sans-serif";
    ctx.fillText("NOVAFLOW", 30, 140);
    ctx.font = "600 20px 'Segoe UI', Arial, sans-serif";
    ctx.fillStyle = "#5b5548";
    ctx.fillText("CINE PREVIS  ·  CAMERA A", 32, 184);
    ctx.strokeStyle = "#1a1b1f";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(30, 208);
    ctx.lineTo(w - 30, 208);
    ctx.stroke();
    ctx.fillStyle = "#16171b";
    ctx.font = "700 30px 'Segoe UI', Arial, sans-serif";
    ctx.fillText("SCENE  03", 30, 246);
    ctx.fillText("TAKE  02", 290, 246);
    ctx.fillStyle = "#5b5548";
    ctx.font = "600 17px 'Segoe UI', Arial, sans-serif";
    ctx.fillText("DIRECTOR", 30, 292);
    ctx.fillText("CAMERA", 290, 292);
    ctx.fillStyle = "#16171b";
    ctx.font = "600 22px 'Segoe UI', Arial, sans-serif";
    ctx.fillText("J. LIN", 30, 324);
    ctx.fillText("A CAM", 290, 324);
    ctx.strokeStyle = "rgba(20, 22, 26, 0.75)";
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, w - 12, h - 12);
  });
}

function standard(
  color: string,
  options: { roughness?: number; metalness?: number; emissive?: string; emissiveIntensity?: number; side?: THREE.Side } = {}
) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: options.roughness ?? 0.7,
    metalness: options.metalness ?? 0.05,
    emissive: options.emissive ?? "#000000",
    emissiveIntensity: options.emissiveIntensity ?? 0,
    side: options.side ?? THREE.FrontSide
  });
}

function basic(
  color: string,
  options: { opacity?: number; transparent?: boolean; blending?: THREE.Blending; side?: THREE.Side; depthWrite?: boolean } = {}
) {
  return new THREE.MeshBasicMaterial({
    color,
    toneMapped: false,
    transparent: options.transparent ?? false,
    opacity: options.opacity ?? 1,
    side: options.side ?? THREE.FrontSide,
    depthWrite: options.depthWrite ?? true,
    blending: options.blending ?? THREE.NormalBlending
  });
}

type ShadowOpts = { cast?: boolean; receive?: boolean };

function addMesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material | THREE.Material[],
  position?: [number, number, number],
  shadow: ShadowOpts = {}
) {
  const mesh = new THREE.Mesh(geometry, material);
  if (position) mesh.position.set(position[0], position[1], position[2]);
  mesh.castShadow = shadow.cast ?? true;
  mesh.receiveShadow = shadow.receive ?? true;
  parent.add(mesh);
  return mesh;
}

function addRounded(
  parent: THREE.Object3D,
  width: number,
  height: number,
  depth: number,
  radius: number,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  shadow: ShadowOpts = {}
) {
  return addMesh(parent, new RoundedBoxGeometry(width, height, depth, 2, radius), material, [x, y, z], shadow);
}

function addBox(
  parent: THREE.Object3D,
  width: number,
  height: number,
  depth: number,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  shadow: ShadowOpts = {}
) {
  return addMesh(parent, new THREE.BoxGeometry(width, height, depth), material, [x, y, z], shadow);
}

function addCylinder(
  parent: THREE.Object3D,
  radiusTop: number,
  radiusBottom: number,
  height: number,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  radialSegments = 24,
  shadow: ShadowOpts = {},
  openEnded = false
) {
  return addMesh(parent, new THREE.CylinderGeometry(radiusTop, radiusBottom, height, radialSegments, 1, openEnded), material, [x, y, z], shadow);
}

function addSphere(
  parent: THREE.Object3D,
  radius: number,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  widthSegments = 20,
  heightSegments = 14,
  shadow: ShadowOpts = {}
) {
  return addMesh(parent, new THREE.SphereGeometry(radius, widthSegments, heightSegments), material, [x, y, z], shadow);
}

function addTorus(
  parent: THREE.Object3D,
  radius: number,
  tube: number,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  radialSegments = 32,
  shadow: ShadowOpts = {}
) {
  return addMesh(parent, new THREE.TorusGeometry(radius, tube, 8, radialSegments), material, [x, y, z], shadow);
}

function addStrut(
  parent: THREE.Object3D,
  from: THREE.Vector3,
  to: THREE.Vector3,
  radiusTop: number,
  radiusBottom: number,
  material: THREE.Material,
  radialSegments = 8,
  shadow: ShadowOpts = {}
) {
  const direction = new THREE.Vector3().subVectors(to, from);
  const length = Math.max(0.001, direction.length());
  const mesh = addMesh(parent, new THREE.CylinderGeometry(radiusTop, radiusBottom, length, radialSegments), material, undefined, shadow);
  mesh.position.copy(from).addScaledVector(direction, 0.5);
  mesh.quaternion.setFromUnitVectors(UP, direction.clone().normalize());
  return mesh;
}

function disposeMaterial(material: THREE.Material) {
  const record = material as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const value = record[key];
    if (value instanceof THREE.Texture) value.dispose();
  }
  material.dispose();
}

/** 递归释放几何体、材质以及材质上挂载的 CanvasTexture。 */
function disposeObject(root: THREE.Object3D) {
  root.traverse((child) => {
    const record = child as unknown as { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
    record.geometry?.dispose();
    const materials = Array.isArray(record.material) ? record.material : record.material ? [record.material] : [];
    materials.forEach(disposeMaterial);
  });
}

function roundedRectShape(width: number, height: number, radius: number) {
  const shape = new THREE.Shape();
  const x = -width / 2;
  const y = -height / 2;
  const r = Math.min(radius, width / 2, height / 2);
  shape.moveTo(x + r, y);
  shape.lineTo(x + width - r, y);
  shape.quadraticCurveTo(x + width, y, x + width, y + r);
  shape.lineTo(x + width, y + height - r);
  shape.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  shape.lineTo(x + r, y + height);
  shape.quadraticCurveTo(x, y + height, x, y + height - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  return shape;
}

/* ------------------------------- 地面 / 舞台 / 地毯 ------------------------------- */

function buildFloor(scene: THREE.Scene, maxAnisotropy: number) {
  const texture = createWoodFloorTexture();
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(4, 4);
  texture.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  const material = new THREE.MeshPhysicalMaterial({
    map: texture,
    color: "#f2dcbf",
    roughness: 0.44,
    metalness: 0.06,
    clearcoat: 0.5,
    clearcoatRoughness: 0.3,
    envMapIntensity: 0.65
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(26, 26), material);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.castShadow = false;
  scene.add(floor);
}

function buildStage(scene: THREE.Scene) {
  const wood = standard("#3a2a20", { roughness: 0.5, metalness: 0.18 });
  const brass = standard("#c29a57", { roughness: 0.3, metalness: 0.9 });
  addCylinder(scene, 2.86, 2.98, 0.1, wood, 0, 0.05, 0, 72, { cast: false, receive: true });
  const trim = addTorus(scene, 2.89, 0.018, brass, 0, 0.104, 0, 100, { cast: false, receive: false });
  trim.rotation.x = Math.PI / 2;
  const underGlow = addTorus(
    scene,
    2.99,
    0.01,
    basic("#ff7ab6", { opacity: 0.6, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    0,
    0.014,
    0,
    100,
    { cast: false, receive: false }
  );
  underGlow.rotation.x = Math.PI / 2;
}

function buildRug(scene: THREE.Scene) {
  const cx = 0;
  const cz = 0.22;
  const layers = [
    { w: 3.96, h: 2.82, r: 0.2, y: 0.103, color: "#472228", rough: 0.96 },
    { w: 3.72, h: 2.58, r: 0.16, y: 0.105, color: "#d2b991", rough: 0.92 },
    { w: 3.58, h: 2.44, r: 0.14, y: 0.107, color: "#7a3337", rough: 0.94 }
  ];
  for (const layer of layers) {
    const mesh = addMesh(
      scene,
      new THREE.ShapeGeometry(roundedRectShape(layer.w, layer.h, layer.r), 14),
      standard(layer.color, { roughness: layer.rough, metalness: 0 }),
      [cx, layer.y, cz],
      { cast: false, receive: true }
    );
    mesh.rotation.x = -Math.PI / 2;
  }
  const trimMat = standard("#d8c29c", { roughness: 0.9, metalness: 0 });
  for (const zOffset of [-0.92, 0.92]) {
    addBox(scene, 3.12, 0.006, 0.032, trimMat, cx, 0.113, cz + zOffset, { cast: false, receive: true });
  }
  const motifMat = standard("#2f605b", { roughness: 0.9, metalness: 0 });
  for (const mx of [-1.5, -1.05, 1.05, 1.5]) {
    const motif = addMesh(scene, new THREE.PlaneGeometry(0.16, 0.16), motifMat, [cx + mx, 0.114, cz], { cast: false, receive: true });
    motif.rotation.set(-Math.PI / 2, 0, Math.PI / 4);
  }
  // 流苏
  const fringeMat = standard("#d9c29a", { roughness: 0.92, metalness: 0 });
  for (const side of [-1, 1]) {
    for (let i = 0; i < 13; i += 1) {
      const z = cz - 1.12 + i * 0.187;
      addBox(scene, 0.075, 0.01, 0.03, fringeMat, cx + side * 2.0, 0.105, z, { cast: false, receive: true });
    }
  }
}

/* --------------------------------- 背景幕布 / 霓虹 --------------------------------- */

function buildBackdrop(scene: THREE.Scene) {
  const curtainGeo = new THREE.PlaneGeometry(11, 4.9, 88, 10);
  const position = curtainGeo.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const y = position.getY(i);
    const worldY = y + 2.45;
    const gather = 0.45 + 0.55 * Math.min(1, worldY / 4.9);
    const fold = Math.sin(x * 2.6 + 0.4) * 0.16 + Math.sin(x * 5.3 + 1.1) * 0.055 + Math.sin(x * 9.5) * 0.02;
    position.setZ(i, fold * gather);
  }
  curtainGeo.computeVertexNormals();
  addMesh(
    scene,
    curtainGeo,
    standard("#1a453f", { roughness: 0.94, metalness: 0.02, side: THREE.DoubleSide }),
    [0, 2.45, -3.55],
    { cast: false, receive: true }
  );

  const darkMetal = standard("#20242b", { roughness: 0.42, metalness: 0.72 });
  const rod = addCylinder(scene, 0.035, 0.035, 11, darkMetal, 0, 4.84, -3.4, 14, { cast: false, receive: false });
  rod.rotation.z = Math.PI / 2;
  for (const x of [-5.35, 5.35]) {
    addCylinder(scene, 0.04, 0.055, 4.86, darkMetal, x, 2.43, -3.44, 12, { cast: false, receive: false });
  }

  // 霓虹灯带
  const neonMat = basic("#ff9ac6");
  const neon = addCylinder(scene, 0.018, 0.018, 5.6, neonMat, 0.45, 2.86, -3.32, 10, { cast: false, receive: false });
  neon.rotation.z = Math.PI / 2;
  const neonHalo = addCylinder(
    scene,
    0.07,
    0.07,
    5.7,
    basic("#ff4d9f", { transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false }),
    0.45,
    2.86,
    -3.32,
    12,
    { cast: false, receive: false }
  );
  neonHalo.rotation.z = Math.PI / 2;

  // 招牌文字
  const signTexture = createSignTexture();
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(3.35, 0.84),
    new THREE.MeshBasicMaterial({ map: signTexture, transparent: true, depthWrite: false, toneMapped: false, opacity: 0.97 })
  );
  sign.position.set(0.45, 3.44, -3.34);
  scene.add(sign);

  // 空气里的微尘，让灯光有体积感
  const rand = mulberry32(99);
  const dustPositions = new Float32Array(64 * 3);
  for (let i = 0; i < 64; i += 1) {
    dustPositions[i * 3] = (rand() - 0.5) * 9;
    dustPositions[i * 3 + 1] = 0.5 + rand() * 2.9;
    dustPositions[i * 3 + 2] = -2.8 + rand() * 7.8;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));
  const dust = new THREE.Points(
    dustGeo,
    new THREE.PointsMaterial({ color: "#ffe2c8", size: 0.022, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true })
  );
  dust.frustumCulled = false;
  scene.add(dust);
}

/* --------------------------------- 主体家具：扶手椅 --------------------------------- */

function buildArmchair(scene: THREE.Scene) {
  const group = new THREE.Group();
  group.position.set(-0.62, 0.11, -0.12);
  group.rotation.y = 0.3;
  scene.add(group);

  const velvet = standard("#b56a3d", { roughness: 0.88, metalness: 0.02 });
  const velvetLight = standard("#c97e49", { roughness: 0.8, metalness: 0.02 });
  const velvetDark = standard("#9f5a31", { roughness: 0.86, metalness: 0.02 });
  const legMat = standard("#3a281d", { roughness: 0.48, metalness: 0.08 });
  const brass = standard("#c29a57", { roughness: 0.3, metalness: 0.9 });

  for (const [lx, lz] of [[-0.47, -0.36], [0.47, -0.36], [-0.47, 0.4], [0.47, 0.4]] as const) {
    addCylinder(group, 0.021, 0.034, 0.3, legMat, lx, 0.15, lz, 12);
    addCylinder(group, 0.027, 0.027, 0.036, brass, lx, 0.018, lz, 12);
  }

  addRounded(group, 1.16, 0.3, 0.92, 0.09, velvet, 0, 0.43, 0);
  addRounded(group, 0.88, 0.2, 0.8, 0.085, velvetLight, 0, 0.64, 0.09);

  const backGroup = new THREE.Group();
  backGroup.position.set(0, 1.0, -0.36);
  backGroup.rotation.x = -0.13;
  group.add(backGroup);
  addRounded(backGroup, 1.04, 1.0, 0.25, 0.1, velvet, 0, 0, 0);
  for (const tx of [-0.3, 0, 0.3]) {
    addRounded(backGroup, 0.22, 0.76, 0.09, 0.045, velvetLight, tx, 0.02, 0.14);
  }
  const topRoll = addCylinder(backGroup, 0.115, 0.115, 1.02, velvetDark, 0, 0.5, -0.06, 20);
  topRoll.rotation.z = Math.PI / 2;

  for (const side of [-1, 1]) {
    addRounded(group, 0.22, 0.48, 0.92, 0.09, velvet, side * 0.58, 0.68, 0.02);
    addRounded(group, 0.25, 0.12, 0.9, 0.055, velvetLight, side * 0.58, 0.93, 0.03);
  }

  // 靠枕
  const pillowCream = standard("#eadcc3", { roughness: 0.9, metalness: 0 });
  const pillowTeal = standard("#2f6661", { roughness: 0.88, metalness: 0 });
  const cream = addRounded(group, 0.44, 0.42, 0.14, 0.075, pillowCream, -0.24, 0.93, -0.02);
  cream.rotation.set(-0.22, 0, 0.16);
  const teal = addRounded(group, 0.32, 0.32, 0.11, 0.06, pillowTeal, 0.25, 0.86, 0.01);
  teal.rotation.set(-0.3, 0.12, -0.2);

  // 搭在扶手上的针织毯
  const throwMat = standard("#d6cbb2", { roughness: 0.95, metalness: 0 });
  const throwStripe = standard("#2f5f5a", { roughness: 0.94, metalness: 0 });
  addRounded(group, 0.3, 0.05, 0.62, 0.022, throwMat, 0.58, 1.0, 0.04);
  addRounded(group, 0.3, 0.42, 0.045, 0.02, throwMat, 0.71, 0.78, 0.07).rotation.z = 0.08;
  addBox(group, 0.305, 0.012, 0.09, throwStripe, 0.58, 1.027, 0.12);
  addBox(group, 0.05, 0.43, 0.052, throwStripe, 0.71, 0.78, 0.07).rotation.z = 0.08;
}

/* ------------------------------- 边几 / 咖啡杯 / 书 ------------------------------- */

function buildSideTable(scene: THREE.Scene) {
  const group = new THREE.Group();
  group.position.set(1.05, 0.11, 0.2);
  scene.add(group);

  const walnut = standard("#5c3d29", { roughness: 0.42, metalness: 0.1 });
  const walnutDark = standard("#3d2a1d", { roughness: 0.5, metalness: 0.14 });
  const brass = standard("#c29a57", { roughness: 0.3, metalness: 0.9 });
  const ceramic = standard("#f0e7d7", { roughness: 0.32, metalness: 0.03 });

  addCylinder(group, 0.43, 0.43, 0.05, walnut, 0, 0.63, 0, 48);
  const edge = addTorus(group, 0.425, 0.012, walnutDark, 0, 0.654, 0, 48);
  edge.rotation.x = Math.PI / 2;
  const inlay = addTorus(group, 0.33, 0.007, brass, 0, 0.658, 0, 48);
  inlay.rotation.x = Math.PI / 2;
  addCylinder(group, 0.035, 0.05, 0.58, brass, 0, 0.34, 0, 16);
  addCylinder(group, 0.26, 0.3, 0.03, walnutDark, 0, 0.03, 0, 36);
  const baseRing = addTorus(group, 0.27, 0.012, brass, 0, 0.034, 0, 40);
  baseRing.rotation.x = Math.PI / 2;

  const TOP = 0.655;

  // 咖啡杯与碟子
  const cup = new THREE.Group();
  cup.position.set(0.13, TOP, 0.1);
  group.add(cup);
  addCylinder(cup, 0.14, 0.112, 0.012, ceramic, 0, 0.008, 0, 28);
  addCylinder(cup, 0.061, 0.043, 0.082, ceramic, 0, 0.055, 0, 28);
  addCylinder(cup, 0.053, 0.053, 0.006, standard("#3a2114", { roughness: 0.35, metalness: 0.02 }), 0, 0.096, 0, 24);
  const rim = addTorus(cup, 0.059, 0.005, ceramic, 0, 0.096, 0, 28);
  rim.rotation.x = Math.PI / 2;
  const handle = addTorus(cup, 0.032, 0.008, ceramic, 0.06, 0.058, 0, 20);
  handle.rotation.y = 0;
  addCylinder(cup, 0.068, 0.068, 0.004, ceramic, 0, 0.014, 0, 24);

  // 两本书
  const bookGroup = new THREE.Group();
  bookGroup.position.set(-0.15, TOP, -0.06);
  bookGroup.rotation.y = 0.32;
  group.add(bookGroup);
  const pages = standard("#e7dcc4", { roughness: 0.9, metalness: 0 });
  addRounded(bookGroup, 0.3, 0.04, 0.21, 0.008, standard("#2c5a56", { roughness: 0.62, metalness: 0.05 }), 0, 0.02, 0);
  addBox(bookGroup, 0.288, 0.026, 0.2, pages, 0.006, 0.02, 0);
  const book2 = new THREE.Group();
  book2.position.set(0.02, 0.058, 0.01);
  book2.rotation.y = -0.24;
  bookGroup.add(book2);
  addRounded(book2, 0.27, 0.036, 0.19, 0.008, standard("#a04d37", { roughness: 0.66, metalness: 0.05 }), 0, 0, 0);
  addBox(book2, 0.258, 0.022, 0.18, pages, 0.004, 0, 0);
  addBox(book2, 0.05, 0.038, 0.19, standard("#d2b06a", { roughness: 0.5, metalness: 0.3 }), 0.073, 0, 0);

  // 小蜡烛
  const candle = new THREE.Group();
  candle.position.set(-0.06, TOP, 0.26);
  group.add(candle);
  addCylinder(candle, 0.048, 0.044, 0.095, standard("#8c5a2b", { roughness: 0.28, metalness: 0.08, emissive: "#ff9a3c", emissiveIntensity: 0.3 }), 0, 0.0475, 0, 24);
  addCylinder(candle, 0.042, 0.042, 0.008, standard("#f1dfbd", { roughness: 0.7 }), 0, 0.095, 0, 20);
  const flame = addSphere(candle, 0.02, basic("#ffd27a"), 0, 0.125, 0, 12, 10, { cast: false, receive: false });
  flame.scale.set(0.8, 1.5, 0.8);
}

/* ------------------------------------ 落地灯 ------------------------------------ */

function buildFloorLamp(scene: THREE.Scene) {
  const group = new THREE.Group();
  group.position.set(-2.32, GROUND_Y, -1.38);
  scene.add(group);
  const brass = standard("#b88c4c", { roughness: 0.32, metalness: 0.9 });
  const darkMetal = standard("#2b2e35", { roughness: 0.42, metalness: 0.72 });

  addCylinder(group, 0.2, 0.25, 0.04, darkMetal, 0, 0.02, 0, 36);
  const baseRing = addTorus(group, 0.235, 0.012, brass, 0, 0.042, 0, 40);
  baseRing.rotation.x = Math.PI / 2;
  addCylinder(group, 0.016, 0.022, 1.94, brass, 0, 1.0, 0, 12);
  const midRing = addTorus(group, 0.027, 0.007, brass, 0, 1.16, 0, 20);
  midRing.rotation.x = Math.PI / 2;

  const shadeMat = standard("#f3d9a9", {
    roughness: 0.84,
    metalness: 0,
    emissive: "#ffb65f",
    emissiveIntensity: 0.55,
    side: THREE.DoubleSide
  });
  addCylinder(group, 0.22, 0.34, 0.44, shadeMat, 0, 2.13, 0, 40, { cast: false, receive: false }, true);
  const topRing = addTorus(group, 0.223, 0.012, brass, 0, 2.35, 0, 40);
  topRing.rotation.x = Math.PI / 2;
  const bottomRing = addTorus(group, 0.343, 0.012, brass, 0, 1.91, 0, 40);
  bottomRing.rotation.x = Math.PI / 2;
  addSphere(group, 0.075, basic("#fff3d6"), 0, 2.02, 0, 16, 12, { cast: false, receive: false });
  addCylinder(group, 0.02, 0.02, 0.12, brass, 0, 2.42, 0, 10);
}

/* ------------------------------------- 盆栽 ------------------------------------- */

function buildPlant(scene: THREE.Scene) {
  const group = new THREE.Group();
  group.position.set(2.32, GROUND_Y, -1.42);
  scene.add(group);

  const potMat = standard("#a85b3d", { roughness: 0.82, metalness: 0.02 });
  const potLight = standard("#bb6b49", { roughness: 0.78, metalness: 0.02 });
  addCylinder(group, 0.3, 0.22, 0.5, potMat, 0, 0.25, 0, 32);
  const rim = addTorus(group, 0.305, 0.03, potLight, 0, 0.5, 0, 30);
  rim.rotation.x = Math.PI / 2;
  addCylinder(group, 0.135, 0.11, 0.05, potMat, 0, 0.015, 0, 24);
  addCylinder(group, 0.27, 0.27, 0.02, standard("#2a1d15", { roughness: 0.98, metalness: 0 }), 0, 0.505, 0, 24);

  const stemMat = standard("#4f5c31", { roughness: 0.8, metalness: 0.02 });
  const stemTargets: [number, number, number][] = [[0.22, 1.38, 0.08], [-0.24, 1.46, 0.02], [0.02, 1.72, -0.08]];
  for (const target of stemTargets) {
    addStrut(group, new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(target[0], target[1], target[2]), 0.016, 0.026, stemMat, 7);
  }
  addStrut(group, new THREE.Vector3(0.05, 1.0, 0), new THREE.Vector3(0.38, 1.3, -0.05), 0.011, 0.018, stemMat, 6);
  addStrut(group, new THREE.Vector3(-0.04, 1.0, 0), new THREE.Vector3(-0.36, 1.28, 0.1), 0.011, 0.018, stemMat, 6);

  const leafGeo = new THREE.SphereGeometry(0.5, 16, 8);
  const veinGeo = new THREE.CylinderGeometry(0.006, 0.007, 1, 5);
  const tones = [
    standard("#3c7548", { roughness: 0.58, metalness: 0.02, side: THREE.DoubleSide }),
    standard("#4f8a50", { roughness: 0.55, metalness: 0.02, side: THREE.DoubleSide }),
    standard("#2f6340", { roughness: 0.6, metalness: 0.02, side: THREE.DoubleSide })
  ];
  const veinMat = standard("#82a968", { roughness: 0.7, metalness: 0 });
  const leaves: { p: [number, number, number]; rx: number; ry: number; rz: number; s: number; tone: number }[] = [
    { p: [0.34, 1.44, 0.1], rx: 0.1, ry: 0.5, rz: -0.5, s: 1.05, tone: 0 },
    { p: [-0.34, 1.5, 0.06], rx: 0.05, ry: 2.6, rz: -0.45, s: 0.95, tone: 1 },
    { p: [0.06, 1.83, -0.08], rx: 0.1, ry: 0.1, rz: -0.5, s: 1.0, tone: 0 },
    { p: [0.46, 1.73, -0.16], rx: 0.08, ry: 1.0, rz: -0.55, s: 0.9, tone: 1 },
    { p: [-0.42, 1.72, -0.14], rx: 0.08, ry: -0.9, rz: -0.52, s: 0.9, tone: 2 },
    { p: [0.15, 1.16, 0.32], rx: 0.2, ry: 0.55, rz: -0.25, s: 0.9, tone: 2 },
    { p: [-0.2, 1.24, 0.33], rx: 0.15, ry: 2.4, rz: -0.3, s: 0.86, tone: 1 },
    { p: [0.52, 1.35, 0.0], rx: 0.1, ry: 1.2, rz: -0.42, s: 0.8, tone: 0 },
    { p: [-0.5, 1.38, -0.02], rx: 0.1, ry: -1.2, rz: -0.45, s: 0.8, tone: 0 },
    { p: [0.0, 1.55, 0.42], rx: 0.2, ry: 0.1, rz: -0.2, s: 0.92, tone: 0 },
    { p: [-0.02, 1.98, 0.16], rx: 0.1, ry: 2.9, rz: -0.62, s: 0.74, tone: 1 },
    { p: [0.36, 1.08, -0.26], rx: 0.15, ry: 1.7, rz: -0.35, s: 0.72, tone: 2 }
  ];
  for (const leaf of leaves) {
    const holder = new THREE.Group();
    holder.position.set(leaf.p[0], leaf.p[1], leaf.p[2]);
    holder.rotation.set(leaf.rx, leaf.ry, leaf.rz);
    group.add(holder);
    const mesh = new THREE.Mesh(leafGeo, tones[leaf.tone]);
    mesh.scale.set(0.64 * leaf.s, 0.055 * leaf.s, 0.3 * leaf.s);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    holder.add(mesh);
    const vein = new THREE.Mesh(veinGeo, veinMat);
    vein.scale.set(1, 0.42 * leaf.s, 1);
    vein.rotation.z = Math.PI / 2;
    vein.position.set(0, 0.034 * leaf.s, 0);
    vein.castShadow = false;
    holder.add(vein);
  }
}

/* ---------------------------------- 柔光箱与灯架 ---------------------------------- */

function buildSoftbox(scene: THREE.Scene, x: number, z: number, warm: boolean) {
  const standMat = standard("#242830", { roughness: 0.42, metalness: 0.7 });
  const rubber = standard("#0b0d10", { roughness: 0.92, metalness: 0.05 });
  const diffuser =
    warm
      ? basic("#fff0d2")
      : basic("#dcecff");

  const hub = new THREE.Vector3(x, 0.52, z);
  for (let i = 0; i < 3; i += 1) {
    const angle = Math.PI / 2 + (i * Math.PI * 2) / 3 + 0.4;
    const foot = new THREE.Vector3(x + Math.cos(angle) * 0.42, 0.035, z + Math.sin(angle) * 0.42);
    addStrut(scene, hub, foot, 0.018, 0.023, standMat, 8, { cast: true, receive: false });
    addSphere(scene, 0.03, rubber, foot.x, 0.03, foot.z, 10, 8);
  }
  addCylinder(scene, 0.02, 0.024, 2.4, standMat, x, 1.55, z, 10);
  addCylinder(scene, 0.036, 0.036, 0.16, standMat, x, 0.58, z, 12);
  addCylinder(scene, 0.02, 0.02, 0.3, standMat, x, 2.72, z, 10);

  const head = new THREE.Group();
  head.position.set(x, 2.78, z);
  head.lookAt(0, 0.8, 0.35);
  scene.add(head);
  addRounded(head, 0.98, 0.74, 0.24, 0.045, standard("#15181d", { roughness: 0.5, metalness: 0.35 }), 0, 0, 0);
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.6), diffuser);
  panel.position.z = 0.128;
  head.add(panel);
  const barMat = standard("#20242a", { roughness: 0.5, metalness: 0.3 });
  for (const bx of [-0.21, 0, 0.21]) addBox(head, 0.012, 0.6, 0.012, barMat, bx, 0, 0.136, { cast: false, receive: false });
  for (const by of [-0.15, 0.15]) addBox(head, 0.84, 0.012, 0.012, barMat, 0, by, 0.136, { cast: false, receive: false });
  const flapMat = standard("#121419", { roughness: 0.62, metalness: 0.2 });
  const topFlap = addBox(head, 0.98, 0.02, 0.26, flapMat, 0, 0.43, 0.14);
  topFlap.rotation.x = -0.42;
  for (const side of [-1, 1]) {
    const flap = addBox(head, 0.02, 0.74, 0.25, flapMat, side * 0.55, 0, 0.13);
    flap.rotation.y = side * 0.38;
  }
}

/* ----------------------------------- 场记板 ----------------------------------- */

function buildClapperboard(scene: THREE.Scene) {
  const group = new THREE.Group();
  group.position.set(0.46, 0.32, 1.24);
  group.rotation.set(-0.24, 0.36, 0.02);
  scene.add(group);

  addRounded(group, 0.58, 0.43, 0.026, 0.015, standard("#15171b", { roughness: 0.5, metalness: 0.25 }), 0, 0, 0);
  const faceTexture = createClapperTexture();
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(0.55, 0.41),
    new THREE.MeshStandardMaterial({ map: faceTexture, roughness: 0.62, metalness: 0.02 })
  );
  face.position.z = 0.014;
  face.receiveShadow = true;
  group.add(face);

  const stick = new THREE.Group();
  stick.position.set(-0.29, 0.225, 0.012);
  stick.rotation.z = 0.15;
  group.add(stick);
  addRounded(stick, 0.58, 0.085, 0.05, 0.014, standard("#17191e", { roughness: 0.55, metalness: 0.2 }), 0.29, 0.03, 0);
  for (let i = 0; i < 8; i += 1) {
    addBox(stick, 0.06, 0.068, 0.008, standard(i % 2 === 0 ? "#111317" : "#e8e2d4", { roughness: 0.6, metalness: 0.02 }), 0.025 + i * 0.07 + 0.03, 0.03, 0.027, { cast: false });
  }
  const hinge = addCylinder(group, 0.018, 0.018, 0.065, standard("#c29a57", { roughness: 0.3, metalness: 0.9 }), -0.28, 0.215, 0.018, 12);
  hinge.rotation.z = Math.PI / 2;
}

/* ---------------------------------- 电影摄影机 ---------------------------------- */

type CameraRigRuntime = {
  root: THREE.Group;
  body: THREE.Group;
  tripod: {
    hub: THREE.Mesh;
    column: THREE.Mesh;
    legs: { mesh: THREE.Mesh; foot: THREE.Mesh }[];
  };
  recMats: THREE.MeshBasicMaterial[];
};

function buildCinemaCameraBody(): { group: THREE.Group; recMats: THREE.MeshBasicMaterial[] } {
  const group = new THREE.Group();
  const recMats: THREE.MeshBasicMaterial[] = [];

  const matteBlack = standard("#121418", { roughness: 0.62, metalness: 0.32 });
  const graphite = standard("#22262d", { roughness: 0.36, metalness: 0.6 });
  const panel = standard("#2f343d", { roughness: 0.46, metalness: 0.55 });
  const lensBlack = standard("#0f1114", { roughness: 0.32, metalness: 0.6 });
  const metal = standard("#b7bdc8", { roughness: 0.28, metalness: 0.94 });
  const brass = standard("#c29a57", { roughness: 0.3, metalness: 0.9 });
  const rubber = standard("#0b0d10", { roughness: 0.94, metalness: 0.04 });
  const wood = standard("#5b3a26", { roughness: 0.5, metalness: 0.04 });
  const lime = standard("#c6ff4a", { roughness: 0.45, metalness: 0.1, emissive: "#9bd62f", emissiveIntensity: 0.45 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: "#08131f",
    roughness: 0.05,
    metalness: 0.65,
    clearcoat: 1,
    clearcoatRoughness: 0.03,
    emissive: "#0f2d47",
    emissiveIntensity: 0.35,
    envMapIntensity: 1.4
  });

  // 15mm 导轨与快装底板
  for (const railX of [-0.1, 0.1]) {
    const rail = addCylinder(group, 0.011, 0.011, 0.68, metal, railX, -0.225, -0.02, 10);
    rail.rotation.x = Math.PI / 2;
  }
  addRounded(group, 0.24, 0.045, 0.52, 0.018, graphite, 0, -0.195, -0.02);

  // 机身
  addRounded(group, 0.32, 0.27, 0.4, 0.04, graphite, 0, -0.03, 0);
  for (const side of [-1, 1]) {
    addRounded(group, 0.016, 0.21, 0.31, 0.007, panel, side * 0.168, -0.03, 0);
    addBox(group, 0.006, 0.018, 0.17, lime, side * 0.179, 0.055, -0.02, { cast: false });
    for (const vy of [-0.085, -0.05, -0.015]) {
      addBox(group, 0.005, 0.009, 0.095, matteBlack, side * 0.179, vy, -0.02, { cast: false });
    }
    for (const [sy, sz] of [[0.08, -0.12], [0.08, 0.12], [-0.14, -0.12], [-0.14, 0.12]] as const) {
      const screw = addCylinder(group, 0.008, 0.008, 0.006, metal, side * 0.18, sy, sz, 8, { cast: false });
      screw.rotation.z = Math.PI / 2;
    }
  }

  // 顶部奶酪板与提手
  addRounded(group, 0.26, 0.035, 0.32, 0.012, panel, 0, 0.12, 0.02);
  addCylinder(group, 0.015, 0.015, 0.1, panel, 0, 0.185, -0.09, 12);
  addCylinder(group, 0.015, 0.015, 0.1, panel, 0, 0.185, 0.13, 12);
  const grip = addCylinder(group, 0.026, 0.026, 0.36, rubber, 0, 0.245, 0.02, 16);
  grip.rotation.x = Math.PI / 2;
  for (const capZ of [-0.17, 0.21]) {
    const cap = addCylinder(group, 0.03, 0.03, 0.022, brass, 0, 0.245, capZ, 16);
    cap.rotation.x = Math.PI / 2;
  }

  // 电子取景器（EVF）与眼罩
  addRounded(group, 0.135, 0.1, 0.17, 0.02, matteBlack, -0.04, 0.35, 0.18);
  const evfPost = addCylinder(group, 0.022, 0.022, 0.19, matteBlack, -0.04, 0.2, 0.15, 10);
  evfPost.rotation.x = 0.08;
  const eyecupMat = rubber.clone();
  eyecupMat.side = THREE.DoubleSide;
  const eyecup = addCylinder(group, 0.05, 0.066, 0.085, eyecupMat, -0.04, 0.35, 0.3, 20, { receive: false }, true);
  eyecup.rotation.x = Math.PI / 2;
  const evfGlass = new THREE.Mesh(new THREE.CircleGeometry(0.04, 20), basic("#14394a", { side: THREE.DoubleSide }));
  evfGlass.position.set(-0.04, 0.35, 0.267);
  group.add(evfGlass);

  // 侧翻监视器（面向导演/摄影指导一侧）
  const monitor = new THREE.Group();
  monitor.position.set(0.288, 0.078, -0.05);
  monitor.rotation.y = 1.12;
  group.add(monitor);
  addRounded(monitor, 0.285, 0.19, 0.032, 0.016, graphite, 0, 0, 0);
  const monitorTexture = createMonitorTexture();
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.225, 0.132),
    new THREE.MeshBasicMaterial({ map: monitorTexture, toneMapped: false })
  );
  screen.position.z = 0.018;
  monitor.add(screen);
  addRounded(monitor, 0.29, 0.014, 0.075, 0.006, matteBlack, 0, 0.1, 0.02);
  addStrut(group, new THREE.Vector3(0.16, 0.04, 0.04), new THREE.Vector3(0.27, 0.07, -0.04), 0.016, 0.016, graphite, 8);
  addSphere(group, 0.028, graphite, 0.274, 0.072, -0.042, 12, 10);

  // 电池与接口
  addRounded(group, 0.24, 0.2, 0.11, 0.028, matteBlack, 0, -0.01, 0.29);
  addBox(group, 0.15, 0.012, 0.006, lime, 0, -0.065, 0.347, { cast: false });
  addBox(group, 0.1, 0.032, 0.005, standard("#c8ccd2", { roughness: 0.5, metalness: 0.3 }), 0, 0.035, 0.347, { cast: false });
  for (const bx of [-0.085, -0.06]) {
    addSphere(group, 0.01, basic("#c6ff4a"), bx, 0.085, 0.345, 10, 8, { cast: false, receive: false });
  }

  // 录制指示灯（机顶 + 监视器边框）
  const recTopMat = basic("#ff3b4f");
  recMats.push(recTopMat);
  addRounded(group, 0.056, 0.046, 0.056, 0.012, matteBlack, 0.112, 0.146, 0.12);
  addSphere(group, 0.017, recTopMat, 0.112, 0.166, 0.12, 14, 10, { cast: false, receive: false });
  const recSideMat = basic("#ff3b4f");
  recMats.push(recSideMat);
  addSphere(group, 0.011, recSideMat, -0.125, 0.078, 0.02, 12, 8, { cast: false, receive: false });

  // 镜头卡口、镜身与对焦环
  const mount = addCylinder(group, 0.112, 0.12, 0.07, matteBlack, 0, -0.01, -0.235, 32);
  mount.rotation.x = Math.PI / 2;
  const mountRing = addTorus(group, 0.108, 0.008, brass, 0, -0.01, -0.272, 36);
  mountRing.rotation.x = 0;
  const barrel = addCylinder(group, 0.088, 0.105, 0.32, lensBlack, 0, -0.01, -0.43, 36);
  barrel.rotation.x = Math.PI / 2;
  for (const [ringZ, ringR, ringMat] of [
    [-0.33, 0.102, panel],
    [-0.4, 0.107, matteBlack],
    [-0.47, 0.112, panel],
    [-0.54, 0.115, matteBlack]
  ] as [number, number, THREE.Material][]) {
    const ring = addTorus(group, ringR, 0.01, ringMat, 0, -0.01, ringZ, 36);
    ring.rotation.x = 0;
  }
  const frontRing = addTorus(group, 0.1, 0.013, matteBlack, 0, -0.01, -0.59, 36);
  frontRing.rotation.x = 0;
  const glass = new THREE.Mesh(new THREE.CircleGeometry(0.086, 36), glassMat);
  glass.position.set(0, -0.01, -0.592);
  glass.rotation.y = Math.PI;
  glass.castShadow = false;
  group.add(glass);

  // 遮光斗与旗板
  addCylinder(group, 0.115, 0.132, 0.07, matteBlack, 0, -0.01, -0.625, 28).rotation.x = Math.PI / 2;
  addRounded(group, 0.46, 0.04, 0.22, 0.012, matteBlack, 0, 0.145, -0.72);
  addRounded(group, 0.46, 0.04, 0.22, 0.012, matteBlack, 0, -0.165, -0.72);
  for (const side of [-1, 1]) {
    addRounded(group, 0.04, 0.27, 0.22, 0.012, matteBlack, side * 0.215, -0.01, -0.72);
  }
  const filterMat = new THREE.MeshPhysicalMaterial({
    color: "#7fb2c8",
    roughness: 0.05,
    metalness: 0.2,
    clearcoat: 1,
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const filter = new THREE.Mesh(new THREE.PlaneGeometry(0.39, 0.27), filterMat);
  filter.position.set(0, -0.01, -0.7);
  filter.castShadow = false;
  group.add(filter);
  const frenchFlag = addBox(group, 0.46, 0.016, 0.26, matteBlack, 0, 0.2, -0.83);
  frenchFlag.rotation.x = -0.32;
  for (const side of [-1, 1]) {
    const sideFlag = addBox(group, 0.016, 0.2, 0.24, matteBlack, side * 0.24, 0.06, -0.8);
    sideFlag.rotation.z = side * 0.22;
  }

  // 跟焦器与木质手柄
  const followFocus = addCylinder(group, 0.052, 0.052, 0.028, matteBlack, 0.19, -0.05, -0.46, 24);
  followFocus.rotation.z = Math.PI / 2;
  const focusHub = addCylinder(group, 0.018, 0.018, 0.034, brass, 0.196, -0.05, -0.46, 14);
  focusHub.rotation.z = Math.PI / 2;
  addStrut(group, new THREE.Vector3(0.2, -0.05, -0.46), new THREE.Vector3(0.25, 0.19, -0.4), 0.008, 0.008, metal, 6);
  addSphere(group, 0.026, rubber, 0.25, 0.19, -0.4, 12, 10);
  const handGrip = addCylinder(group, 0.034, 0.034, 0.22, wood, 0.205, -0.115, 0.06, 16);
  handGrip.rotation.x = Math.PI / 2;
  for (const gz of [-0.055, 0.175]) {
    const clamp = addCylinder(group, 0.04, 0.04, 0.022, metal, 0.205, -0.115, gz, 16);
    clamp.rotation.x = Math.PI / 2;
  }

  return { group, recMats };
}

function buildCinemaCameraRig(scene: THREE.Scene): CameraRigRuntime {
  const root = new THREE.Group();
  root.name = "cinema-camera-rig";
  scene.add(root);
  const { group: body, recMats } = buildCinemaCameraBody();
  root.add(body);

  const legMat = standard("#1d2026", { roughness: 0.42, metalness: 0.68 });
  const rubber = standard("#0b0d10", { roughness: 0.92, metalness: 0.05 });
  const brass = standard("#c29a57", { roughness: 0.3, metalness: 0.9 });
  const legs: { mesh: THREE.Mesh; foot: THREE.Mesh }[] = [];
  for (let i = 0; i < 3; i += 1) {
    const mesh = addMesh(root, new THREE.CylinderGeometry(0.022, 0.036, 1, 10), legMat);
    mesh.frustumCulled = false;
    const foot = addSphere(root, 0.046, rubber, 0, 0.04, 0, 12, 8);
    foot.frustumCulled = false;
    legs.push({ mesh, foot });
  }
  const hub = addCylinder(root, 0.085, 0.1, 0.1, standard("#262a31", { roughness: 0.38, metalness: 0.7 }), 0, 1.0, 0, 20);
  hub.frustumCulled = false;
  const collar = addTorus(hub, 0.092, 0.012, brass, 0, 0.03, 0, 24, { cast: false });
  collar.rotation.x = Math.PI / 2;
  const column = addMesh(root, new THREE.CylinderGeometry(0.028, 0.034, 1, 12), legMat);
  column.castShadow = true;
  column.frustumCulled = false;

  return { root, body, tripod: { hub, column, legs }, recMats };
}

function alignUnitCylinder(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3) {
  _v1.subVectors(to, from);
  const length = Math.max(0.001, _v1.length());
  mesh.position.copy(from).addScaledVector(_v1, 0.5);
  _v2.copy(_v1).normalize();
  mesh.quaternion.setFromUnitVectors(UP, _v2);
  mesh.scale.set(1, length, 1);
}

function updateCameraRig(rig: CameraRigRuntime, x: number, y: number, z: number, target: THREE.Vector3, roll: number) {
  rig.root.position.set(x, 0, z);
  rig.body.position.set(0, y, 0);
  rig.body.lookAt(target.x, target.y, target.z);
  // Object3D.lookAt 会让 +Z 朝向目标，而摄影机模型的镜头在本地 -Z 方向；
  // 旋转 180° 让实体摄影机镜头与机位视线一致地朝向 target。
  rig.body.rotateY(Math.PI);
  if (roll) rig.body.rotateZ(roll);

  const hubY = Math.max(0.06, Math.min(y - 0.3, y - 0.16));
  const feetRadius = 0.5;
  const angles = [Math.PI / 2 - 0.72, Math.PI / 2 + 0.72, -Math.PI / 2];
  for (let i = 0; i < rig.tripod.legs.length; i += 1) {
    const leg = rig.tripod.legs[i];
    const angle = angles[i];
    const footX = Math.cos(angle) * feetRadius;
    const footZ = Math.sin(angle) * feetRadius;
    _v1.set(0, hubY, 0);
    _v2.set(footX, 0.045, footZ);
    alignUnitCylinder(leg.mesh, _v1, _v2);
    leg.foot.position.set(footX, 0.042, footZ);
  }
  rig.tripod.hub.position.set(0, hubY, 0);
  _v1.set(0, hubY, 0);
  _v2.set(0, Math.max(hubY + 0.03, y - 0.2), 0);
  alignUnitCylinder(rig.tripod.column, _v1, _v2);
}

/* --------------------------------- 灯光 / 世界装配 --------------------------------- */

function buildStudioLights(scene: THREE.Scene, compact: boolean) {
  scene.add(new THREE.HemisphereLight("#cfe2ff", "#2b1b12", 0.62));

  const key = new THREE.DirectionalLight("#ffe0bd", 2.45);
  key.position.set(-4.6, 6.4, 4.8);
  key.target.position.set(0, 0.8, 0.25);
  key.castShadow = true;
  const mapSize = compact ? 512 : 1024;
  key.shadow.mapSize.set(mapSize, mapSize);
  key.shadow.camera.left = -5.4;
  key.shadow.camera.right = 5.4;
  key.shadow.camera.top = 5.4;
  key.shadow.camera.bottom = -5.4;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 20;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.03;
  scene.add(key);
  scene.add(key.target);

  const warmFill = new THREE.SpotLight("#ffd0a0", 70, 16, Math.PI * 0.32, 0.78, 2);
  warmFill.position.set(-3.1, 2.9, -1.9);
  warmFill.target.position.set(0, 0.9, 0.3);
  scene.add(warmFill);
  scene.add(warmFill.target);

  const coolFill = new THREE.SpotLight("#a9d8ff", 45, 16, Math.PI * 0.34, 0.82, 2);
  coolFill.position.set(3.2, 2.9, -1.7);
  coolFill.target.position.set(0, 0.9, 0.3);
  scene.add(coolFill);
  scene.add(coolFill.target);

  const pinkRim = new THREE.PointLight("#ff5fa2", 26, 9, 2);
  pinkRim.position.set(0, 3.0, -2.9);
  scene.add(pinkRim);

  const lampLight = new THREE.PointLight("#ffb469", 10, 6, 2);
  lampLight.position.set(-2.32, 2.15, -1.38);
  scene.add(lampLight);

  const candleLight = new THREE.PointLight("#ffb066", 1.6, 2.2, 2);
  candleLight.position.set(1.0, 0.92, 0.46);
  scene.add(candleLight);
}

type StudioWorld = {
  editorCamera: THREE.PerspectiveCamera;
  shotCamera: THREE.PerspectiveCamera;
  rig: CameraRigRuntime;
  pathGroup: THREE.Group;
  guideGroup: THREE.Group;
  trailMesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  trailGlow: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  groundTrail: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  cameraMarker: THREE.Group;
  aimLine: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  recMats: THREE.MeshBasicMaterial[];
};

/** 全尺寸与 compact 共用的摄影棚构建入口：供景、主体、摄影机、灯光与轨迹图层。 */
function buildStudioWorld(scene: THREE.Scene, renderer: THREE.WebGLRenderer, compact: boolean): StudioWorld {
  const guideScale = compact ? 1.45 : 1;
  buildFloor(scene, renderer.capabilities.getMaxAnisotropy());
  buildStage(scene);
  buildRug(scene);
  buildBackdrop(scene);
  buildStudioLights(scene, compact);
  buildArmchair(scene);
  buildSideTable(scene);
  buildFloorLamp(scene);
  buildPlant(scene);
  buildSoftbox(scene, -3.25, -1.95, true);
  buildSoftbox(scene, 3.35, -1.7, false);
  buildClapperboard(scene);
  const rig = buildCinemaCameraRig(scene);

  const pathGroup = new THREE.Group();
  pathGroup.name = "camera-path";
  scene.add(pathGroup);
  const guideGroup = new THREE.Group();
  guideGroup.name = "camera-guides";
  scene.add(guideGroup);

  // 已行进轨迹：亮色管体 + 外发光 + 地面投影
  const trailMesh = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({ color: "#d9ff7a", transparent: true, opacity: 0.97, toneMapped: false, depthWrite: false })
  );
  trailMesh.name = "camera-trail";
  trailMesh.frustumCulled = false;
  trailMesh.renderOrder = 6;
  trailMesh.visible = false;
  guideGroup.add(trailMesh);

  const trailGlow = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({
      color: "#c6ff4a",
      transparent: true,
      opacity: 0.17,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      depthWrite: false
    })
  );
  trailGlow.frustumCulled = false;
  trailGlow.renderOrder = 5;
  trailGlow.visible = false;
  guideGroup.add(trailGlow);

  const groundTrail = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({
      color: "#d9ff7a",
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );
  groundTrail.frustumCulled = false;
  groundTrail.renderOrder = 4;
  groundTrail.visible = false;
  guideGroup.add(groundTrail);

  // 随摄影机移动的地面进度环
  const cameraMarker = new THREE.Group();
  cameraMarker.name = "camera-progress-marker";
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.15 * guideScale, 0.2 * guideScale, 44),
    new THREE.MeshBasicMaterial({ color: "#c6ff4a", transparent: true, opacity: 0.92, side: THREE.DoubleSide, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.003;
  cameraMarker.add(ring);
  const halo = new THREE.Mesh(
    new THREE.RingGeometry(0.25 * guideScale, 0.275 * guideScale, 48),
    new THREE.MeshBasicMaterial({ color: "#ff9fca", transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending })
  );
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.002;
  cameraMarker.add(halo);
  guideGroup.add(cameraMarker);

  // 机位到目标的瞄准线
  const aimGeometry = new THREE.BufferGeometry();
  const aimPositions = new Float32Array(6);
  aimGeometry.setAttribute("position", new THREE.BufferAttribute(aimPositions, 3));
  const aimLine = new THREE.Line(
    aimGeometry,
    new THREE.LineBasicMaterial({ color: "#7fe4ff", transparent: true, opacity: 0.34, toneMapped: false, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  aimLine.frustumCulled = false;
  aimLine.renderOrder = 3;
  guideGroup.add(aimLine);

  const editorCamera = new THREE.PerspectiveCamera(44, 1, 0.05, 120);
  editorCamera.position.set(EDITOR_POSITION[0], EDITOR_POSITION[1], EDITOR_POSITION[2]);
  editorCamera.lookAt(EDITOR_TARGET[0], EDITOR_TARGET[1], EDITOR_TARGET[2]);

  const shotCamera = new THREE.PerspectiveCamera(45, 1, 0.03, 120);
  shotCamera.position.set(BASE_POSITION[0], BASE_POSITION[1], BASE_POSITION[2]);
  shotCamera.lookAt(BASE_TARGET[0], BASE_TARGET[1], BASE_TARGET[2]);

  return { editorCamera, shotCamera, rig, pathGroup, guideGroup, trailMesh, trailGlow, groundTrail, cameraMarker, aimLine, recMats: rig.recMats };
}

/* --------------------------------- 轨迹几何辅助 --------------------------------- */

function createRibbonGeometry(points: THREE.Vector3[], halfWidth: number, yOffset: number) {
  const count = points.length;
  const positions = new Float32Array(Math.max(2, count) * 2 * 3);
  const indices: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(count - 1, i + 1)];
    let dx = next.x - prev.x;
    let dz = next.z - prev.z;
    const length = Math.hypot(dx, dz) || 1;
    dx /= length;
    dz /= length;
    const sx = dz * halfWidth;
    const sz = -dx * halfWidth;
    const point = points[i];
    positions[i * 6 + 0] = point.x + sx;
    positions[i * 6 + 1] = groundYAt(point.x + sx, point.z + sz) + yOffset;
    positions[i * 6 + 2] = point.z + sz;
    positions[i * 6 + 3] = point.x - sx;
    positions[i * 6 + 4] = groundYAt(point.x - sx, point.z - sz) + yOffset;
    positions[i * 6 + 5] = point.z - sz;
    if (i < count - 1) {
      const a = i * 2;
      const b = i * 2 + 1;
      const c = i * 2 + 2;
      const d = i * 2 + 3;
      indices.push(a, b, c, b, d, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return geometry;
}

function createKeyframeLabel(text: string, accent: string) {
  const texture = createCanvasTexture(192, 88, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    roundRectPath(ctx, 5, 8, w - 10, h - 16, 32);
    ctx.fillStyle = "rgba(7, 9, 14, 0.84)";
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = "#f5f7fa";
    ctx.font = "600 46px 'Segoe UI', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, w / 2, h / 2 + 2);
  });
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(0.5, 0.23, 1);
  return sprite;
}

type StudioRuntime = StudioWorld & {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls | null;
  envTarget: THREE.WebGLRenderTarget;
  curve: THREE.CatmullRomCurve3 | null;
  pathLength: number;
  lastTrailU: number;
  guideScale: number;
};

function hideTrail(runtime: StudioRuntime) {
  runtime.trailMesh.visible = false;
  runtime.trailGlow.visible = false;
  runtime.groundTrail.visible = false;
}

/** 重建“已行进”高亮轨迹：管状尾迹 + 发光层 + 地面投影。 */
function rebuildTrail(runtime: StudioRuntime, curve: THREE.CatmullRomCurve3, u: number) {
  const safeU = clamp(u, 0, 1);
  runtime.lastTrailU = safeU;
  if (safeU < 0.004 || runtime.pathLength < 0.06) {
    hideTrail(runtime);
    return;
  }
  const gs = runtime.guideScale;
  const count = Math.max(8, Math.round(safeU * 72));
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= count; i += 1) {
    points.push(curve.getPoint((i / count) * safeU));
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || !Number.isFinite(last.x) || last.distanceTo(first) < 0.03) {
    hideTrail(runtime);
    return;
  }
  const trailCurve = new THREE.CatmullRomCurve3(points, false, "catmullrom", 0.25);
  const segments = Math.max(8, count);
  runtime.trailMesh.geometry.dispose();
  runtime.trailMesh.geometry = new THREE.TubeGeometry(trailCurve, segments, 0.032 * gs, 6, false);
  runtime.trailMesh.visible = true;
  runtime.trailGlow.geometry.dispose();
  runtime.trailGlow.geometry = new THREE.TubeGeometry(trailCurve, segments, 0.082 * gs, 6, false);
  runtime.trailGlow.visible = true;
  runtime.groundTrail.geometry.dispose();
  runtime.groundTrail.geometry = createRibbonGeometry(points, 0.075 * gs, 0.024);
  runtime.groundTrail.visible = true;
}

/* ------------------------------------------------------------------ */
/* 组件                                                                */
/* ------------------------------------------------------------------ */

export const CameraPrevisStage = memo(function CameraPrevisStage({
  config,
  onChange,
  compact = false
}: {
  config: Record<string, unknown>;
  onChange?: (patch: Record<string, unknown>) => void;
  compact?: boolean;
}) {
  const duration = Math.max(0.5, Number(config.duration) || 5);
  const intensity = Math.max(0, Math.min(10, Number(config.intensity) || 5));
  const preset = String(config.preset || "dolly-in");
  const keyframes = useMemo(
    () => parseCameraKeyframes(config.keyframes, duration, preset, intensity),
    [config.keyframes, duration, intensity, preset]
  );
  const presetLabel = PRESETS.find((item) => item.id === preset)?.label ?? "自定义机位";
  const shortPreset = presetLabel.split(" ")[0];

  const mountRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<StudioRuntime | null>(null);
  const controllerRef = useRef<{
    startLoop: () => void;
    stopLoop: () => void;
    requestRender: () => void;
  } | null>(null);
  const keyframesRef = useRef<CameraKeyframe[]>(keyframes);
  const durationRef = useRef(duration);
  const playingRef = useRef(false);
  const throughRef = useRef(false);
  const timeRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [throughCamera, setThroughCamera] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  // Compact previews are expensive WebGL scenes: defer mounting until the node
  // is near the viewport, and unmount when it scrolls far away. Full-size
  // previews (the inspector) are always mounted because they are singular.
  const [visible, setVisible] = useState(!compact);
  const shouldMount = !compact || visible;

  keyframesRef.current = keyframes;
  durationRef.current = duration;
  playingRef.current = playing;
  throughRef.current = compact ? false : throughCamera;

  useEffect(() => {
    if (!compact) {
      setVisible(true);
      return;
    }
    const root = rootRef.current;
    if (!root || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry?.isIntersecting) {
          // Let React Flow finish its initial paint before initialising WebGL.
          if (timer === null) {
            timer = setTimeout(() => {
              timer = null;
              setVisible(true);
            }, 60);
          }
        } else {
          clearTimer();
          setVisible(false);
        }
      },
      { rootMargin: "400px 400px 400px 400px" }
    );
    observer.observe(root);
    return () => {
      observer.disconnect();
      clearTimer();
    };
  }, [compact]);

  const emit = (patch: Record<string, unknown>) => {
    onChange?.(patch);
  };

  /* ---------------------------- 渲染器与动画循环 ---------------------------- */
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !shouldMount) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#07090e");
    scene.fog = new THREE.Fog("#07090e", 14, 34);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, compact ? 1.25 : 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.setAttribute("role", "img");
    renderer.domElement.setAttribute("aria-label", compact ? "运镜节点 3D 场景预览" : "运镜 3D 预演舞台");
    mount.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    const envTarget = pmrem.fromScene(room, 0.04);
    room.dispose();
    pmrem.dispose();
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.42;

    const world = buildStudioWorld(scene, renderer, compact);
    const { editorCamera, shotCamera, rig, pathGroup, guideGroup } = world;

    let controls: OrbitControls | null = null;
    if (!compact) {
      controls = new OrbitControls(editorCamera, renderer.domElement);
      controls.target.set(EDITOR_TARGET[0], EDITOR_TARGET[1], EDITOR_TARGET[2]);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.minDistance = 2.4;
      controls.maxDistance = 19;
      controls.maxPolarAngle = Math.PI * 0.485;
      controls.minPolarAngle = 0.12;
      controls.enablePan = true;
      controls.screenSpacePanning = true;
      controls.update();
    }

    const runtime: StudioRuntime = {
      ...world,
      scene,
      renderer,
      controls,
      envTarget,
      curve: null,
      pathLength: 0,
      lastTrailU: -1,
      guideScale: compact ? 1.45 : 1
    };
    runtimeRef.current = runtime;

    const targetVec = new THREE.Vector3();
    const splinePos = new THREE.Vector3();
    let raf = 0;
    let pendingRender = 0;
    let loopRunning = false;
    let last = performance.now();
    let uiClock = 0;
    let controlsInteracting = false;
    let settleUntil = 0;

    // A single render pass. Previously this ran permanently at 60fps for every
    // camera node (even paused compact previews), keeping the main thread and
    // GPU busy whenever a canvas contained camera nodes. Now frames are drawn
    // on demand; a RAF loop only runs while playing or orbiting.
    const drawFrame = (now: number) => {
      const delta = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      const activePlaying = playingRef.current;
      const total = Math.max(0.001, durationRef.current);
      if (activePlaying) {
        timeRef.current += delta;
        if (timeRef.current >= total) timeRef.current = timeRef.current % total;
        uiClock += delta;
        if (uiClock > 0.1) {
          uiClock = 0;
          setElapsed(timeRef.current);
        }
      }

      const throughView = throughRef.current;
      rig.root.visible = !throughView;
      pathGroup.visible = !throughView;
      guideGroup.visible = !throughView;
      if (controls) controls.enabled = !throughView;

      const sample = sampleCameraState(keyframesRef.current, timeRef.current, total);
      if (sample) {
        let px = sample.position[0];
        let py = sample.position[1];
        let pz = sample.position[2];
        const u = clamp(sample.curveU, 0, 1);
        const spline = runtime.curve && runtime.pathLength > 0.06 ? runtime.curve : null;
        if (spline) {
          splinePos.copy(spline.getPoint(u));
          if (Number.isFinite(splinePos.x) && Number.isFinite(splinePos.y) && Number.isFinite(splinePos.z)) {
            px = splinePos.x;
            py = splinePos.y;
            pz = splinePos.z;
          }
        }
        targetVec.set(sample.target[0], sample.target[1], sample.target[2]);
        updateCameraRig(rig, px, py, pz, targetVec, sample.roll);

        shotCamera.position.set(px, py, pz);
        shotCamera.lookAt(targetVec);
        if (sample.roll) shotCamera.rotateZ(sample.roll);
        shotCamera.fov = clamp(sample.fov, 10, 140);
        shotCamera.updateProjectionMatrix();

        // REC 灯：播放时按节奏闪烁
        const blink = activePlaying ? 0.35 + 0.65 * (Math.sin(timeRef.current * 9.5) > 0 ? 1 : 0) : 0.5;
        for (const mat of runtime.recMats) mat.color.setRGB(blink, 0.22 * blink, 0.3 * blink);

        // 摄影机地面投影进度环
        runtime.cameraMarker.position.set(px, groundYAt(px, pz) + 0.026, pz);
        runtime.cameraMarker.scale.setScalar(activePlaying ? 1 + Math.sin(timeRef.current * 7) * 0.07 : 1);

        // 瞄准线
        const aimAttribute = runtime.aimLine.geometry.getAttribute("position") as THREE.BufferAttribute;
        aimAttribute.setXYZ(0, px, py, pz);
        aimAttribute.setXYZ(1, targetVec.x, targetVec.y, targetVec.z);
        aimAttribute.needsUpdate = true;

        // 已行进轨迹
        if (spline) {
          if (runtime.lastTrailU < 0 || Math.abs(u - runtime.lastTrailU) > 0.0025) {
            rebuildTrail(runtime, spline, u);
          }
        } else {
          hideTrail(runtime);
          runtime.lastTrailU = 0;
        }
      }

      controls?.update();
      renderer.render(scene, throughView ? shotCamera : editorCamera);
    };

    const loop = (now: number) => {
      drawFrame(now);
      if (playingRef.current || controlsInteracting || now < settleUntil) {
        raf = requestAnimationFrame(loop);
      } else {
        loopRunning = false;
        raf = 0;
      }
    };
    const startLoop = () => {
      if (loopRunning) return;
      loopRunning = true;
      last = performance.now();
      raf = requestAnimationFrame(loop);
    };
    const stopLoop = () => {
      loopRunning = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };
    const requestRender = () => {
      if (loopRunning || pendingRender) return;
      pendingRender = requestAnimationFrame((now) => {
        pendingRender = 0;
        drawFrame(now);
      });
    };

    const onControlsStart = () => {
      controlsInteracting = true;
      startLoop();
    };
    const onControlsEnd = () => {
      controlsInteracting = false;
      settleUntil = performance.now() + 420;
      startLoop();
    };
    if (controls) {
      controls.addEventListener("start", onControlsStart);
      controls.addEventListener("end", onControlsEnd);
    }
    controllerRef.current = { startLoop, stopLoop, requestRender };

    const resize = () => {
      const width = Math.max(1, mount.clientWidth);
      const height = Math.max(1, mount.clientHeight);
      renderer.setSize(width, height, false);
      editorCamera.aspect = width / height;
      shotCamera.aspect = width / height;
      editorCamera.updateProjectionMatrix();
      shotCamera.updateProjectionMatrix();
      requestRender();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(mount);
    resize();
    requestRender();

    return () => {
      stopLoop();
      cancelAnimationFrame(pendingRender);
      observer.disconnect();
      if (controls) {
        controls.removeEventListener("start", onControlsStart);
        controls.removeEventListener("end", onControlsEnd);
      }
      runtime.controls?.dispose();
      runtimeRef.current = null;
      controllerRef.current = null;
      disposeObject(scene);
      scene.environment = null;
      scene.clear();
      envTarget.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
    };
  }, [compact, shouldMount]);

  /* ------------------------------ 轨迹实时重建 ------------------------------ */
  useEffect(() => {
    // Coalesce rapid camera-config edits (typing duration/intensity/keyframes)
    // instead of rebuilding TubeGeometry + labels for every keystroke. During
    // continuous drags/typing only the final state incurs the geometry cost.
    const rebuildTimer = setTimeout(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const group = runtime.pathGroup;
    disposeObject(group);
    group.clear();
    runtime.curve = null;
    runtime.pathLength = 0;
    runtime.lastTrailU = -1;
    hideTrail(runtime);

    if (keyframes.length < 2) {
      controllerRef.current?.requestRender();
      return;
    }
    const gs = compact ? 1.45 : 1;
    const positions = keyframes.map((frame) => new THREE.Vector3(frame.position[0], frame.position[1], frame.position[2]));
    const curve = new THREE.CatmullRomCurve3(positions, false, "catmullrom", 0.35);
    curve.arcLengthDivisions = 240;
    const pathLength = curve.getLength();
    const hasPath = pathLength > 0.06;
    runtime.curve = curve;
    runtime.pathLength = hasPath ? pathLength : 0;

    if (hasPath) {
      // 基础路径：粉色发光管体 + 外发光 + 地面投影
      const baseMat = new THREE.MeshStandardMaterial({
        color: "#ff6fae",
        emissive: "#ff2d87",
        emissiveIntensity: 1.5,
        roughness: 0.35,
        metalness: 0.1,
        transparent: true,
        opacity: 0.82
      });
      const baseTube = new THREE.Mesh(new THREE.TubeGeometry(curve, 140, 0.03 * gs, 8, false), baseMat);
      baseTube.castShadow = false;
      baseTube.receiveShadow = false;
      baseTube.renderOrder = 3;
      group.add(baseTube);

      const glowTube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 96, 0.085 * gs, 8, false),
        basic("#ff4d9c", { transparent: true, opacity: 0.14, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      glowTube.castShadow = false;
      glowTube.receiveShadow = false;
      glowTube.renderOrder = 2;
      group.add(glowTube);

      const baseRibbon = new THREE.Mesh(
        createRibbonGeometry(curve.getPoints(120), 0.07 * gs, 0.017),
        basic("#ff7ab6", { transparent: true, opacity: 0.36, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
      );
      baseRibbon.castShadow = false;
      baseRibbon.receiveShadow = false;
      baseRibbon.frustumCulled = false;
      baseRibbon.renderOrder = 1;
      group.add(baseRibbon);

      // 行进方向箭头
      for (const u of [0.28, 0.52, 0.76]) {
        const point = curve.getPoint(u);
        const tangent = curve.getTangent(u).normalize();
        const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.055 * gs, 0.17 * gs, 10), basic("#ffd0e6"));
        arrow.position.copy(point).addScaledVector(tangent, 0.02);
        arrow.quaternion.setFromUnitVectors(UP, tangent);
        arrow.castShadow = false;
        arrow.receiveShadow = false;
        arrow.renderOrder = 4;
        group.add(arrow);
      }
    }

    // 关键帧机位点（悬停信标 + 地面圆环 + 编号）
    const markers = hasPath ? keyframes : [keyframes[0]];
    markers.forEach((frame, index) => {
      const [x, y, z] = frame.position;
      const isStart = index === 0;
      const isEnd = hasPath && index === markers.length - 1;
      const color = isStart ? "#c6ff4a" : isEnd ? "#ffd166" : "#ff7ab6";
      const groundY = groundYAt(x, z);
      const beacon = addSphere(group, (isStart || isEnd ? 0.075 : 0.06) * gs, basic(color), x, y + 0.36, z, 16, 12, { cast: false, receive: false });
      beacon.renderOrder = 5;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.13 * gs, 0.175 * gs, 36),
        basic(color, { opacity: 0.8, transparent: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x, groundY + 0.014, z);
      ring.renderOrder = 3;
      group.add(ring);
      addStrut(group, new THREE.Vector3(x, y + 0.02, z), new THREE.Vector3(x, y + 0.3, z), 0.007 * gs, 0.007 * gs, basic(color, { opacity: 0.6, transparent: true, depthWrite: false }), 6, { cast: false, receive: false });
      if (y - groundY > 0.3) {
        addStrut(group, new THREE.Vector3(x, groundY + 0.01, z), new THREE.Vector3(x, y - 0.05, z), 0.006 * gs, 0.006 * gs, basic(color, { opacity: 0.2, transparent: true, depthWrite: false }), 6, { cast: false, receive: false });
      }
      // compact 视口很窄，机位较多时只保留首尾编号，避免文字互相遮挡。
      if (!compact || markers.length <= 3 || index === 0 || index === markers.length - 1) {
        const label = createKeyframeLabel(`${String(index + 1).padStart(2, "0")}`, color);
        label.position.set(x, y + 0.64, z);
        label.scale.set(0.5 * gs, 0.23 * gs, 1);
        group.add(label);
      }
    });

    // 目标点与目标轨迹
    const targetPoints = keyframes.map((frame) => new THREE.Vector3(frame.target[0], frame.target[1], frame.target[2]));
    const targetCurve = new THREE.CatmullRomCurve3(targetPoints, false, "catmullrom", 0.3);
    if (targetCurve.getLength() > 0.04) {
      const targetLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(targetCurve.getPoints(100)),
        new THREE.LineDashedMaterial({ color: "#59d8ff", transparent: true, opacity: 0.55, dashSize: 0.15, gapSize: 0.1, toneMapped: false })
      );
      targetLine.computeLineDistances();
      targetLine.renderOrder = 2;
      group.add(targetLine);
    }
    const seenTargets: THREE.Vector3[] = [];
    for (const point of targetPoints) {
      if (seenTargets.some((seen) => seen.distanceTo(point) < 0.06)) continue;
      seenTargets.push(point);
      const diamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.06 * gs, 0), basic("#59d8ff"));
      diamond.position.copy(point);
      diamond.renderOrder = 4;
      group.add(diamond);
    }
    controllerRef.current?.requestRender();
    }, 45);
    return () => clearTimeout(rebuildTimer);
  }, [keyframes, compact]);

  /* -------------------------- 按需渲染控制（播放/暂停） -------------------------- */
  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (playing) {
      controller.startLoop();
    } else {
      controller.stopLoop();
      controller.requestRender();
    }
  }, [playing, compact, shouldMount]);

  // Scrubbing, switching camera view and keyframe edits redraw exactly once
  // while paused; the RAF loop already handles them during playback.
  useEffect(() => {
    controllerRef.current?.requestRender();
  }, [elapsed, throughCamera, keyframes, duration]);

  /* ------------------------------- 时长同步 ------------------------------- */
  useEffect(() => {
    if (timeRef.current > duration) {
      timeRef.current = duration;
      setElapsed(duration);
    }
  }, [duration]);

  /* ------------------------------- 编辑动作 ------------------------------- */
  function applyPreset(nextPreset = preset) {
    emit({ preset: nextPreset, keyframes: presetKeyframes(nextPreset, duration, intensity) });
    timeRef.current = 0;
    setElapsed(0);
  }

  function updateKeyframe(index: number, patch: Partial<CameraKeyframe>) {
    const next = keyframes.map((frame, i) => (i === index ? { ...frame, ...patch } : frame));
    emit({ keyframes: next });
  }

  function addKeyframe() {
    emit({ keyframes: insertCameraKeyframe(keyframes, duration, timeRef.current) });
  }

  function removeKeyframe(index: number) {
    if (keyframes.length <= 2) return;
    emit({ keyframes: keyframes.filter((_, i) => i !== index) });
  }

  function togglePlaying() {
    setPlaying((value) => {
      const next = !value;
      if (!next) setElapsed(timeRef.current);
      return next;
    });
  }

  function scrub(value: number) {
    timeRef.current = value;
    setElapsed(value);
  }

  /* --------------------------- compact：节点内嵌视口 --------------------------- */
  if (compact) {
    return (
      <div
        ref={rootRef}
        data-camera-previs="compact"
        className="nokey relative h-[150px] w-full overflow-hidden rounded-xl border border-white/[0.08] bg-black"
      >
        {!visible ? (
          <div className="pointer-events-none absolute inset-0 grid place-items-center bg-[#07090e] text-[9px] text-white/35">
            3D 预演加载中…
          </div>
        ) : null}
        <div ref={mountRef} className="absolute inset-0" />
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,transparent_45%,rgba(0,0,0,0.42)_100%)]" />
        <div className="pointer-events-none absolute left-2 top-2 flex items-center gap-1.5 rounded-full border border-white/10 bg-black/55 px-2 py-1 text-[9px] text-white/72 backdrop-blur">
          <Camera className="size-2.5 text-[#ff7ab6]" />
          <span className="font-medium tracking-wide">{shortPreset}</span>
          <span className="text-white/35">·</span>
          <span className="inline-flex items-center gap-1 text-[#c6ff4a]">
            <i className="inline-block size-1.5 rounded-full bg-[#c6ff4a]" />
            轨迹
          </span>
        </div>
        {playing ? (
          <div className="pointer-events-none absolute right-2 top-2 flex items-center gap-1 rounded-full border border-[#ff5a7a]/30 bg-black/55 px-2 py-1 text-[9px] font-medium text-[#ff8ba0] backdrop-blur">
            <span className="inline-block size-1.5 animate-pulse rounded-full bg-[#ff4d66]" />
            REC
          </div>
        ) : null}
        <div
          className="nodrag nowheel absolute inset-x-0 bottom-0 z-10 flex items-center gap-1.5 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-2 pb-2 pt-6"
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            aria-label={playing ? "暂停运镜" : "播放运镜"}
            title={playing ? "暂停运镜" : "播放运镜"}
            className="nodrag grid size-6 shrink-0 place-items-center rounded-md border border-white/15 bg-white/[0.1] text-white transition hover:bg-white/[0.18] active:translate-y-px"
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            onClick={togglePlaying}
          >
            {playing ? <Pause className="size-3" /> : <Play className="size-3 fill-current" />}
          </button>
          <input
            type="range"
            aria-label="运镜进度"
            min={0}
            max={duration}
            step={0.01}
            value={elapsed}
            onChange={(event) => scrub(Number(event.target.value))}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
            className="nodrag h-1 min-w-0 flex-1 cursor-pointer accent-[#c6ff4a]"
          />
          <span className="w-8 shrink-0 text-right font-mono text-[9px] tabular-nums text-white/70">{elapsed.toFixed(1)}s</span>
        </div>
      </div>
    );
  }

  /* ------------------------------ full：完整预演台 ------------------------------ */
  return (
    <div className="nokey space-y-4">
      <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-black">
        <div className="relative aspect-[16/10]">
          <div ref={mountRef} className="absolute inset-0" />
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,transparent_45%,rgba(0,0,0,0.45)_100%)]" />
          {throughCamera ? (
            <div className="pointer-events-none absolute inset-0">
              <div className="absolute inset-x-0 top-[10%] h-px bg-white/10" />
              <div className="absolute inset-x-0 bottom-[10%] h-px bg-white/10" />
              <div className="absolute inset-y-0 left-[10%] w-px bg-white/10" />
              <div className="absolute inset-y-0 right-[10%] w-px bg-white/10" />
            </div>
          ) : null}
          <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2 rounded-full border border-white/10 bg-black/45 px-2.5 py-1 text-[9px] text-white/65 backdrop-blur">
            <Camera className="size-3 text-[#ff7ab6]" />
            {throughCamera ? "机位视图" : "导演视图"}
          </div>
          {playing ? (
            <div className="pointer-events-none absolute right-3 top-3 flex items-center gap-1.5 rounded-full border border-[#ff5a7a]/30 bg-black/50 px-2.5 py-1 text-[9px] font-medium text-[#ff8ba0] backdrop-blur">
              <span className="inline-block size-1.5 animate-pulse rounded-full bg-[#ff4d66]" />
              REC · 运镜中
            </div>
          ) : !throughCamera ? (
            <div className="pointer-events-none absolute right-3 top-3 flex items-center gap-2 rounded-full border border-white/10 bg-black/45 px-2.5 py-1 text-[9px] text-white/55 backdrop-blur">
              <span className="inline-flex items-center gap-1"><i className="inline-block size-1.5 rounded-full bg-[#ff7ab6]" />轨迹</span>
              <span className="inline-flex items-center gap-1"><i className="inline-block size-1.5 rounded-full bg-[#c6ff4a]" />已行进</span>
              <span className="inline-flex items-center gap-1"><i className="inline-block size-1.5 rounded-full bg-[#ffd166]" />机位</span>
            </div>
          ) : null}
          <div className="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-xl border border-white/10 bg-black/55 p-2 backdrop-blur">
            <Button size="icon" variant="secondary" className="size-7 shrink-0" aria-label={playing ? "暂停运镜" : "播放运镜"} onClick={togglePlaying}>
              {playing ? <Pause className="size-3" /> : <Play className="size-3 fill-current" />}
            </Button>
            <input
              type="range"
              aria-label="运镜进度"
              min={0}
              max={duration}
              step={0.01}
              value={elapsed}
              onChange={(event) => scrub(Number(event.target.value))}
              className="min-w-0 flex-1 accent-[#ff7ab6]"
            />
            <span className="w-12 text-right font-mono text-[9px] tabular-nums text-white/55">{elapsed.toFixed(1)}s</span>
            <button
              type="button"
              aria-label={throughCamera ? "切换到导演视图" : "切换到机位视图"}
              onClick={() => setThroughCamera((value) => !value)}
              className={cn("grid size-7 shrink-0 place-items-center rounded-lg border text-[9px]", throughCamera ? "border-[#ff7ab6]/40 bg-[#ff7ab6]/10 text-[#ff9fca]" : "border-white/10 text-white/50")}
              title={throughCamera ? "切换到导演视图" : "切换到机位视图"}
            >
              <Video className="size-3" />
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label="运镜预设">
          <Select value={preset} onChange={(event) => applyPreset(event.target.value)}>
            {PRESETS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </Select>
        </Field>
        <Field label="时长（秒）">
          <Input type="number" min={0.5} max={60} step={0.5} value={duration} onChange={(event) => emit({ duration: Number(event.target.value) })} />
        </Field>
        <Field label="运动强度" hint={`${intensity}/10`}>
          <input type="range" min={0} max={10} step={1} value={intensity} onChange={(event) => emit({ intensity: Number(event.target.value) })} className="h-10 w-full accent-[#ff7ab6]" />
        </Field>
        <Field label="镜头 FOV">
          <Input type="number" min={18} max={90} value={keyframes[0]?.fov || 45} onChange={(event) => updateKeyframe(0, { fov: Number(event.target.value) })} />
        </Field>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => applyPreset()}><RotateCcw className="size-3" /> 应用预设</Button>
        <Button size="sm" variant="subtle" onClick={addKeyframe}><Plus className="size-3" /> 添加关键帧</Button>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--subtle)]">关键帧</span>
          <span className="text-[9px] text-[var(--subtle)]">{keyframes.length} 个机位</span>
        </div>
        <div className="scrollbar-thin max-h-72 space-y-2 overflow-y-auto pr-1">
          {keyframes.map((frame, index) => (
            <div key={index} className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-2.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[10px] font-medium text-[var(--muted-strong)]">
                  <i className={cn("inline-block size-1.5 rounded-full", index === 0 ? "bg-[#c6ff4a]" : index === keyframes.length - 1 ? "bg-[#ffd166]" : "bg-[#ff7ab6]")} />
                  机位 {index + 1} · {frame.t.toFixed(2)}s
                </span>
                <button onClick={() => removeKeyframe(index)} disabled={keyframes.length <= 2} className="text-[var(--subtle)] transition hover:text-red-400 disabled:opacity-30" aria-label={`删除机位 ${index + 1}`}><Trash2 className="size-3" /></button>
              </div>
              <div className="grid grid-cols-6 gap-1.5">
                {(["position", "target"] as const).map((key) =>
                  frame[key].map((value, axis) => (
                    <Input
                      key={`${key}-${axis}`}
                      type="number"
                      step={0.1}
                      value={value}
                      onChange={(event) => {
                        const next = [...frame[key]] as [number, number, number];
                        next[axis] = Number(event.target.value);
                        updateKeyframe(index, { [key]: next });
                      }}
                      className="h-7 px-1 text-center font-mono text-[9px]"
                    />
                  ))
                )}
              </div>
              <div className="mt-1 grid grid-cols-6 gap-1.5 text-center text-[8px] text-[var(--subtle)]">
                <span>X</span><span>Y</span><span>Z</span><span>TX</span><span>TY</span><span>TZ</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-white/[0.06] bg-white/[0.018] p-3 text-[9px] leading-4 text-[var(--subtle)]">
        3D 预演台使用机位轨迹与目标点生成镜头运动。粉色管体是预设轨道，亮绿色是已行进路径，地面投影与进度环跟随实体摄影机；导演视图可拖动旋转 / 滚轮缩放。渲染时会将其映射为视频的推拉、平移与缩放运动；关键帧也会写入节点配置，便于后续继续调整。
      </div>
    </div>
  );
});
