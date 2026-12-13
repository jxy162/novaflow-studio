"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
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

function vec(value: unknown, fallback: [number, number, number]) {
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

export function CameraPrevisStage({
  config,
  onChange
}: {
  config: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const duration = Math.max(0.5, Number(config.duration) || 5);
  const intensity = Math.max(0, Math.min(10, Number(config.intensity) || 5));
  const preset = String(config.preset || "dolly-in");
  const keyframes = useMemo(() => {
    const raw = Array.isArray(config.keyframes) ? config.keyframes : [];
    const parsed = raw
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
      .map((item, index) => ({
        t: Number(item.t) || (index / Math.max(1, raw.length - 1)) * duration,
        position: vec(item.position, BASE_POSITION),
        target: vec(item.target, BASE_TARGET),
        fov: Number(item.fov) || 45,
        roll: Number(item.roll) || 0
      })) as CameraKeyframe[];
    return parsed.length >= 2 ? parsed.sort((a, b) => a.t - b.t) : presetKeyframes(preset, duration, intensity);
  }, [config.keyframes, duration, intensity, preset]);

  const mountRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const editorCameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const shotCameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const pathGroupRef = useRef<THREE.Group | null>(null);
  const timeRef = useRef(0);
  const playingRef = useRef(false);
  const throughRef = useRef(false);
  const keyframesRef = useRef<CameraKeyframe[]>(keyframes);
  const durationRef = useRef(duration);
  const [playing, setPlaying] = useState(false);
  const [throughCamera, setThroughCamera] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  keyframesRef.current = keyframes;
  durationRef.current = duration;
  playingRef.current = playing;
  throughRef.current = throughCamera;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#090b0f");
    scene.fog = new THREE.Fog("#090b0f", 9, 24);
    const editorCamera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
    editorCamera.position.set(6.5, 4.2, 7.5);
    editorCamera.lookAt(0, 1, 0);
    const shotCamera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
    shotCamera.position.set(0, 1.6, 5.5);
    shotCamera.lookAt(0, 1.1, 0);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";

    const controls = new OrbitControls(editorCamera, renderer.domElement);
    controls.target.set(0, 1.1, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 2.2;
    controls.maxDistance = 20;
    controls.maxPolarAngle = Math.PI * 0.48;

    scene.add(new THREE.HemisphereLight("#dbeafe", "#0b0d12", 1.8));
    const key = new THREE.DirectionalLight("#ffffff", 3.2);
    key.position.set(4, 7, 5);
    scene.add(key);
    const rim = new THREE.PointLight("#ff7ab6", 16, 14);
    rim.position.set(-4, 2.5, -3.5);
    scene.add(rim);

    const grid = new THREE.GridHelper(20, 40, "#343a46", "#1b2029");
    grid.position.y = 0;
    scene.add(grid);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(20, 20),
      new THREE.MeshStandardMaterial({ color: "#0d1118", roughness: 0.92, metalness: 0.08 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.01;
    scene.add(ground);

    const subject = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.34, 1.1, 8, 18),
      new THREE.MeshStandardMaterial({ color: "#c6ff4a", roughness: 0.45, metalness: 0.16 })
    );
    body.position.y = 1.1;
    subject.add(body);
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.25, 24, 18),
      new THREE.MeshStandardMaterial({ color: "#e8ffd0", roughness: 0.4 })
    );
    head.position.y = 2.02;
    subject.add(head);
    const marker = new THREE.Mesh(
      new THREE.RingGeometry(0.68, 0.72, 48),
      new THREE.MeshBasicMaterial({ color: "#ff7ab6", transparent: true, opacity: 0.7, side: THREE.DoubleSide })
    );
    marker.rotation.x = -Math.PI / 2;
    marker.position.y = 0.02;
    subject.add(marker);
    scene.add(subject);

    const pathGroup = new THREE.Group();
    scene.add(pathGroup);
    pathGroupRef.current = pathGroup;
    sceneRef.current = scene;
    editorCameraRef.current = editorCamera;
    shotCameraRef.current = shotCamera;
    rendererRef.current = renderer;
    controlsRef.current = controls;

    const resize = () => {
      const width = mount.clientWidth || 1;
      const height = mount.clientHeight || 1;
      renderer.setSize(width, height, false);
      editorCamera.aspect = width / height;
      shotCamera.aspect = width / height;
      editorCamera.updateProjectionMatrix();
      shotCamera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(mount);
    resize();

    let raf = 0;
    let last = performance.now();
    let uiClock = 0;
    const animate = (now: number) => {
      const delta = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (playingRef.current) {
        timeRef.current += delta;
        if (timeRef.current > durationRef.current) timeRef.current = 0;
        uiClock += delta;
        if (uiClock > 0.12) {
          uiClock = 0;
          setElapsed(timeRef.current);
        }
      }
      const frames = keyframesRef.current;
      if (frames.length >= 2) {
        const progress = Math.max(0, Math.min(1, timeRef.current / durationRef.current));
        const clamped = progress * (frames.length - 1);
        const index = Math.min(frames.length - 2, Math.floor(clamped));
        const local = clamped - index;
        const a = frames[index];
        const b = frames[index + 1];
        const pos = new THREE.Vector3(...a.position).lerp(new THREE.Vector3(...b.position), local);
        const target = new THREE.Vector3(...a.target).lerp(new THREE.Vector3(...b.target), local);
        shotCamera.position.copy(pos);
        shotCamera.fov = a.fov + (b.fov - a.fov) * local;
        shotCamera.updateProjectionMatrix();
        shotCamera.lookAt(target);
      }
      controls.update();
      renderer.render(scene, throughRef.current ? shotCamera : editorCamera);
      raf = requestAnimationFrame(animate);
    };
    raf = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
      pathGroup.clear();
      scene.clear();
    };
  }, []);

  useEffect(() => {
    const group = pathGroupRef.current;
    if (!group) return;
    while (group.children.length) {
      const child = group.children.pop();
      if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
        child.geometry?.dispose();
        const material = child.material;
        if (Array.isArray(material)) material.forEach((item) => item.dispose());
        else material?.dispose();
      }
    }
    if (keyframes.length < 2) return;
    const positions = keyframes.map((frame) => new THREE.Vector3(...frame.position));
    const targets = keyframes.map((frame) => new THREE.Vector3(...frame.target));
    const curve = new THREE.CatmullRomCurve3(positions, false, "catmullrom", 0.25);
    const path = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(curve.getPoints(100)),
      new THREE.LineBasicMaterial({ color: "#ff7ab6", transparent: true, opacity: 0.85 })
    );
    group.add(path);
    const targetCurve = new THREE.CatmullRomCurve3(targets, false, "catmullrom", 0.25);
    group.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(targetCurve.getPoints(100)),
        new THREE.LineDashedMaterial({ color: "#59d8ff", transparent: true, opacity: 0.55, dashSize: 0.15, gapSize: 0.1 })
      )
    );
    keyframes.forEach((frame, index) => {
      const point = new THREE.Mesh(
        new THREE.SphereGeometry(index === 0 ? 0.12 : 0.09, 16, 12),
        new THREE.MeshBasicMaterial({ color: index === 0 ? "#c6ff4a" : "#ff7ab6" })
      );
      point.position.set(...frame.position);
      group.add(point);
      const targetPoint = new THREE.Mesh(
        new THREE.SphereGeometry(0.055, 12, 10),
        new THREE.MeshBasicMaterial({ color: "#59d8ff" })
      );
      targetPoint.position.set(...frame.target);
      group.add(targetPoint);
    });
  }, [keyframes]);

  useEffect(() => {
    timeRef.current = Math.min(timeRef.current, duration);
  }, [duration]);

  function applyPreset(nextPreset = preset) {
    onChange({ preset: nextPreset, keyframes: presetKeyframes(nextPreset, duration, intensity) });
    timeRef.current = 0;
    setElapsed(0);
  }

  function updateKeyframe(index: number, patch: Partial<CameraKeyframe>) {
    const next = keyframes.map((frame, i) => (i === index ? { ...frame, ...patch } : frame));
    onChange({ keyframes: next });
  }

  function addKeyframe() {
    const last = keyframes[keyframes.length - 1] || { t: 0, position: BASE_POSITION, target: BASE_TARGET, fov: 45, roll: 0 };
    const next = [...keyframes, { ...last, t: Math.min(duration, (last.t || 0) + 1) }].sort((a, b) => a.t - b.t);
    onChange({ keyframes: next });
  }

  function removeKeyframe(index: number) {
    if (keyframes.length <= 2) return;
    onChange({ keyframes: keyframes.filter((_, i) => i !== index) });
  }

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-black">
        <div className="relative aspect-[16/10]">
          <div ref={mountRef} className="absolute inset-0" />
          <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2 rounded-full border border-white/10 bg-black/45 px-2.5 py-1 text-[9px] text-white/65 backdrop-blur">
            <Camera className="size-3 text-[#ff7ab6]" />
            {throughCamera ? "机位视图" : "导演视图"}
          </div>
          <div className="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-xl border border-white/10 bg-black/55 p-2 backdrop-blur">
            <Button size="icon" variant="secondary" className="size-7 shrink-0" onClick={() => setPlaying((value) => !value)}>
              {playing ? <Pause className="size-3" /> : <Play className="size-3 fill-current" />}
            </Button>
            <input
              type="range"
              min={0}
              max={duration}
              step={0.01}
              value={elapsed}
              onChange={(event) => {
                const value = Number(event.target.value);
                timeRef.current = value;
                setElapsed(value);
              }}
              className="min-w-0 flex-1 accent-[#ff7ab6]"
            />
            <span className="w-12 text-right font-mono text-[9px] text-white/55">{elapsed.toFixed(1)}s</span>
            <button
              onClick={() => setThroughCamera((value) => !value)}
              className={cn("grid size-7 place-items-center rounded-lg border text-[9px]", throughCamera ? "border-[#ff7ab6]/40 bg-[#ff7ab6]/10 text-[#ff9fca]" : "border-white/10 text-white/50")}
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
          <Input type="number" min={0.5} max={60} step={0.5} value={duration} onChange={(event) => onChange({ duration: Number(event.target.value) })} />
        </Field>
        <Field label="运动强度" hint={`${intensity}/10`}>
          <input type="range" min={0} max={10} step={1} value={intensity} onChange={(event) => onChange({ intensity: Number(event.target.value) })} className="h-10 w-full accent-[#ff7ab6]" />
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
                <span className="text-[10px] font-medium text-[var(--muted-strong)]">机位 {index + 1} · {frame.t.toFixed(2)}s</span>
                <button onClick={() => removeKeyframe(index)} disabled={keyframes.length <= 2} className="text-[var(--subtle)] transition hover:text-red-400 disabled:opacity-30"><Trash2 className="size-3" /></button>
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
        3D 预演台使用机位轨迹与目标点生成镜头运动。渲染时会将其映射为视频的推拉、平移与缩放运动；关键帧也会写入节点配置，便于后续继续调整。
      </div>
    </div>
  );
}