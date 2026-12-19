// Studio performance benchmark (Windows desktop runtime).
//
// Usage:
//   pnpm desktop:prepare
//   $env:NOVAFLOW_DEV_ELECTRON="1"; node scripts/studio-perf-bench.mjs baseline
// or against a packaged app:
//   pnpm desktop:dist
//   node scripts/studio-perf-bench.mjs packaged
// Optional: NOVAFLOW_PACKAGED_EXE=<path to NovaFlow Studio.exe>
// Optional graph sizing: NOVAFLOW_BENCH_CAMERAS / NOVAFLOW_BENCH_EDITS /
//   NOVAFLOW_BENCH_STITCHES / NOVAFLOW_BENCH_SIMPLE_CHAINS.
//
// It creates a temporary userData app instance, builds a synthetic graph
// (default: 144 nodes / 102 edges incl. 6 camera, 6 edit and 6 stitch chains),
// then measures initial render, 2s idle main-thread work, real pan/zoom input
// via CDP, prompt typing latency and JS heap. Results are printed as
// PERF_BENCH_REPORT JSON and saved next to the temporary userData.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const repo = process.env.NOVAFLOW_REPO || resolve(dirname(fileURLToPath(import.meta.url)), "..");
const label = process.argv[2] || "run";
const base = join(process.env.TEMP, "novaflow-perf", `run-${Date.now()}-${label}`);
const userData = join(base, "user-data");
mkdirSync(base, { recursive: true });
const debugPort = 9340;
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const useDev = process.env.NOVAFLOW_DEV_ELECTRON === "1";
const appExe = useDev
  ? join(repo, "node_modules", "electron", "dist", "electron.exe")
  : process.env.NOVAFLOW_PACKAGED_EXE || join(repo, "release", "win-unpacked", "NovaFlow Studio.exe");
const appArgs = useDev
  ? ["desktop/main.cjs", `--user-data-dir=${userData}`, `--remote-debugging-port=${debugPort}`]
  : [`--user-data-dir=${userData}`, `--remote-debugging-port=${debugPort}`];
const electron = spawn(appExe, appArgs, { cwd: repo, env, stdio: "ignore" });
let exited = false;
electron.on("exit", () => { exited = true; });
let ws;
let nextId = 1;
const pending = new Map();
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, method });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function waitUntil(fn, label, timeout = 120000, interval = 300) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { const v = await fn(); if (v) return v; } catch (error) { last = error; }
    await delay(interval);
  }
  throw new Error(`timeout waiting for ${label}${last ? `: ${last.message}` : ""}`);
}

function buildGraph() {
  const nodes = [];
  const edges = [];
  const add = (id, type, x, y, labelText, config) => {
    nodes.push({ id, type, position: { x, y }, data: { label: labelText, config } });
  };
  const link = (id, source, target, sourceHandle = "video", targetHandle = "video") => {
    edges.push({ id, source, sourceHandle, target, targetHandle });
  };
  const chains = [];
  const cameraCount = Number(process.env.NOVAFLOW_BENCH_CAMERAS ?? 6);
  const editCount = Number(process.env.NOVAFLOW_BENCH_EDITS ?? 6);
  const stitchCount = Number(process.env.NOVAFLOW_BENCH_STITCHES ?? 6);
  const simpleCount = Number(process.env.NOVAFLOW_BENCH_SIMPLE_CHAINS ?? 24);
  for (let i = 0; i < cameraCount; i += 1) chains.push({ kind: "camera", i });
  for (let i = 0; i < editCount; i += 1) chains.push({ kind: "edit", i });
  for (let i = 0; i < stitchCount; i += 1) chains.push({ kind: "stitch", i });
  for (let i = 0; i < simpleCount; i += 1) chains.push({ kind: "simple", i });
  chains.forEach((chain, index) => {
    const col = index % 3;
    const row = Math.floor(index / 3);
    const x = 60 + col * 1500;
    const y = 80 + row * 250;
    const { kind, i } = chain;
    const p = `p-${kind}-${i}`;
    const v = `v-${kind}-${i}`;
    add(p, "prompt", x, y + 30, `${kind} Prompt ${i}`, { text: `镜头提示词 ${kind} ${i}：暖色室内光，缓慢推镜` });
    add(v, "video", x + 290, y, `${kind} Video ${i}`, { providerId: "", model: "", prompt: "", negativePrompt: "", duration: 5, aspectRatio: "16:9", resolution: "720p", count: 1 });
    edges.push({ id: `e-p-${kind}-${i}`, source: p, sourceHandle: "text", target: v, targetHandle: "prompt" });
    if (kind === "simple") {
      const o = `o-${kind}-${i}`;
      add(o, "output", x + 870, y + 40, `Output ${i}`, { filename: `shot-${i}` });
      link(`e-v-${kind}-${i}`, v, o);
    } else if (kind === "camera") {
      const c = `cam-${i}`;
      const o = `o-${kind}-${i}`;
      add(c, "camera", x + 580, y, `Camera ${i}`, { preset: "dolly-in", intensity: 5, duration: 5 });
      add(o, "output", x + 870, y + 40, `Output ${kind}-${i}`, { filename: `cam-${i}` });
      link(`e-v-${kind}-${i}`, v, c);
      link(`e-c-${kind}-${i}`, c, o);
    } else if (kind === "edit") {
      const ed = `edit-${i}`;
      const o = `o-${kind}-${i}`;
      add(ed, "edit", x + 580, y, `Edit ${i}`, { width: 1280, height: 720, clips: [{ trimStart: 0, trimEnd: 5, speed: 1, volume: 1, muted: false, transition: "cut" }] });
      add(o, "output", x + 870, y + 40, `Output ${kind}-${i}`, { filename: `edit-${i}` });
      link(`e-v-${kind}-${i}`, v, ed);
      link(`e-ed-${kind}-${i}`, ed, o);
    } else {
      const st = `stitch-${i}`;
      const o = `o-${kind}-${i}`;
      add(st, "stitch", x + 580, y, `Stitch ${i}`, { width: 1280, height: 720, fps: 24, clips: [{ trimStart: 0, trimEnd: 5, speed: 1, volume: 1, muted: false, transition: "cut" }] });
      add(o, "output", x + 870, y + 40, `Output ${kind}-${i}`, { filename: `stitch-${i}` });
      link(`e-v-${kind}-${i}`, v, st);
      link(`e-st-${kind}-${i}`, st, o);
    }
  });
  return { nodes, edges };
}

async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result?.value;
}
async function evaluateJson(expression) {
  const value = await evaluate(`(async () => { const value = await (${expression}); return JSON.stringify(value); })()`);
  return JSON.parse(value || "null");
}
async function closeApp() {
  if (exited) return;
  try {
    spawn("powershell.exe", ["-NoProfile", "-Command", "Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*NovaFlow Studio*' -and ($_.Path -like '*win-unpacked*' -or $_.Path -like '*node_modules*electron*') } | ForEach-Object { [void]$_.CloseMainWindow() }"], { stdio: "ignore" });
    await delay(7000);
    if (!exited) { try { electron.kill(); } catch {} await delay(1000); }
  } catch {}
}

const report = { label, checks: {}, ok: false, runtimeErrors: [] };
try {
  const appUrl = await waitUntil(() => {
    const log = join(userData, "logs", "desktop.log");
    if (!existsSync(log)) return null;
    return readFileSync(log, "utf8").match(/NovaFlow desktop ready (http:\/\/\S+)/)?.[1] || null;
  }, "desktop ready", 120000, 700);
  report.appUrl = appUrl;
  const target = await waitUntil(async () => {
    const list = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((r) => r.json());
    return list.find((item) => item.type === "page" && item.url.startsWith(appUrl)) || null;
  }, "CDP page", 30000, 500);
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener("open", resolve, { once: true }); ws.addEventListener("error", reject, { once: true }); });
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (!message.id) {
      if (message.method === "Runtime.exceptionThrown") {
        report.runtimeErrors.push(String(message.params?.exceptionDetails?.exception?.description || message.params?.exceptionDetails?.text || "exception"));
      }
      return;
    }
    const waiter = pending.get(message.id);
    pending.delete(message.id);
    if (waiter) message.error ? waiter.reject(new Error(`${waiter.method}: ${message.error.message}`)) : waiter.resolve(message.result);
  });
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Performance.enable");

  const api = async (path, init = {}) => {
    const response = await fetch(`${appUrl}${path}`, init);
    const text = await response.text();
    let body;
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: response.status, body };
  };
  await waitUntil(async () => {
    try { return await evaluate("document.readyState === 'complete' && document.title.includes('NovaFlow')"); } catch { return false; }
  }, "initial page", 30000, 300);
  await delay(600);

  const graph = buildGraph();
  report.graph = { nodes: graph.nodes.length, edges: graph.edges.length };
  const created = await api("/api/workflows", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: `Perf Benchmark ${label}`, template: "blank" }) });
  report.checks.createWorkflow = created.status === 201;
  const workflowId = created.body?.workflow?.id;
  const patched = await api(`/api/workflows/${workflowId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ graph, version: 1 }) });
  report.checks.patchGraph = patched.status === 200;
  if (!report.checks.patchGraph) throw new Error(`patch graph failed: ${patched.status} ${JSON.stringify(patched.body).slice(0, 500)}`);

  await send("Page.navigate", { url: `${appUrl}/studio/${workflowId}` });
  const navStart = Date.now();
  await waitUntil(() => evaluate(`document.readyState === 'complete'`), "studio loaded", 60000, 200);
  await waitUntil(() => evaluate(`document.querySelectorAll('.react-flow__node').length >= ${graph.nodes.length}`), "all nodes rendered", 120000, 300);
  report.initialRenderMs = Date.now() - navStart;
  await delay(2500);
  report.cameraPreviews = await evaluateJson(`(() => ({
    compactNodes: document.querySelectorAll('[data-camera-previs="compact"]').length,
    compactCanvases: document.querySelectorAll('[data-camera-previs="compact"] canvas').length,
    placeholders: Array.from(document.querySelectorAll('[data-camera-previs="compact"]')).filter((el) => el.innerText.includes('加载中')).length
  }))()`);
  report.cameraObserverProbe = await evaluateJson(`(async () => {
    const el = document.querySelector('[data-camera-previs="compact"]');
    if (!el) return { error: 'no compact node' };
    const rect = el.getBoundingClientRect();
    const result = await new Promise((resolve) => {
      const io = new IntersectionObserver((entries) => {
        const entry = entries[0];
        io.disconnect();
        resolve({ isIntersecting: entry.isIntersecting, ratio: entry.intersectionRatio, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, bottom: rect.bottom }, viewport: { w: innerWidth, h: innerHeight } });
      }, { rootMargin: '400px 400px 400px 400px' });
      io.observe(el);
      setTimeout(() => { io.disconnect(); resolve({ timeout: true, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, bottom: rect.bottom }, viewport: { w: innerWidth, h: innerHeight } }); }, 500);
    });
    return result;
  })()`);

  // Inject long task observer + helpers in page context.
  await evaluate(`(() => {
    window.__perfLong = [];
    try { new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__perfLong.push(Math.round(e.duration)); }).observe({ entryTypes: ['longtask'] }); } catch {}
    return true;
  })()`);

  const metrics0 = (await send("Performance.getMetrics")).metrics;
  const idleStart = Date.now();
  const idle = await evaluateJson(`(async () => {
    let n = 0; let last = performance.now(); const gaps = []; let raf;
    const tick = (now) => { gaps.push(now - last); last = now; n++; raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    await new Promise((r) => setTimeout(r, 2000));
    cancelAnimationFrame(raf);
    const sorted = gaps.slice().sort((a,b)=>a-b);
    window.__perfLong = [];
    return { frames: n, avg: gaps.reduce((a,b)=>a+b,0)/Math.max(1,gaps.length), p95: sorted[Math.floor(sorted.length*0.95)] || 0, max: Math.max(...gaps, 0), over50: gaps.filter(x=>x>50).length };
  })()`);
  const metrics1 = (await send("Performance.getMetrics")).metrics;
  report.idle2s = { ...idle, wallMs: Date.now() - idleStart, taskMs: Math.round(((metrics1.find(m=>m.name==='TaskDuration')?.value||0)-(metrics0.find(m=>m.name==='TaskDuration')?.value||0))*1000), scriptMs: Math.round(((metrics1.find(m=>m.name==='ScriptDuration')?.value||0)-(metrics0.find(m=>m.name==='ScriptDuration')?.value||0))*1000), longTasks: await evaluate(`window.__perfLong.length`) };

  // Pan/zoom benchmark: real CDP wheel events, collect JF frame gaps from inside the page.
  const paneCenter = await evaluateJson(`(() => { const pane = document.querySelector('.react-flow__pane') || document.querySelector('.react-flow__renderer'); if (!pane) return null; const r = pane.getBoundingClientRect(); return { x: Math.round(r.left + r.width * 0.58), y: Math.round(r.top + r.height * 0.5) }; })()`);
  if (!paneCenter) throw new Error("no react flow pane for pan test");
  await evaluate(`(() => { window.__perfLong = []; window.__perfFrames = []; window.__perfLast = performance.now(); window.__perfViewportBefore = document.querySelector('.react-flow__viewport')?.style.transform || ''; const tick = (now) => { window.__perfFrames.push(now - window.__perfLast); window.__perfLast = now; window.__perfRaf = requestAnimationFrame(tick); }; window.__perfRaf = requestAnimationFrame(tick); return true; })()`);
  const panMetrics0 = (await send("Performance.getMetrics")).metrics;
  const panStart = Date.now();
  for (let i = 0; i < 40; i += 1) {
    await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: paneCenter.x, y: paneCenter.y, deltaX: 0, deltaY: -90 });
    await delay(16);
  }
  await delay(300);
  const pan = await evaluateJson(`(() => { cancelAnimationFrame(window.__perfRaf); const gaps = window.__perfFrames; const sorted = gaps.slice().sort((a,b)=>a-b); const after = document.querySelector('.react-flow__viewport')?.style.transform || ''; return { frames: gaps.length, avg: gaps.reduce((a,b)=>a+b,0)/Math.max(1,gaps.length), p95: sorted[Math.floor(sorted.length*0.95)] || 0, max: Math.max(...gaps, 0), over50: gaps.filter(x=>x>50).length, longTasks: (window.__perfLong || []).slice(), changed: window.__perfViewportBefore !== after }; })()`);
  const panMetrics1 = (await send("Performance.getMetrics")).metrics;
  report.panZoom = {
    ...pan,
    wallMs: Date.now() - panStart,
    taskMs: Math.round(((panMetrics1.find(m=>m.name==='TaskDuration')?.value||0)-(panMetrics0.find(m=>m.name==='TaskDuration')?.value||0))*1000),
    scriptMs: Math.round(((panMetrics1.find(m=>m.name==='ScriptDuration')?.value||0)-(panMetrics0.find(m=>m.name==='ScriptDuration')?.value||0))*1000)
  };

  // Fit everything back into view so nodes can be clicked reliably.
  await evaluate(`document.querySelector('.react-flow__controls-fitview')?.click()`);
  await delay(1200);

  async function selectNode(nodeId) {
    const rect = await evaluateJson(`(() => { const el = document.querySelector('.react-flow__node[data-id="${nodeId}"]'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 30), width: r.width, height: r.height }; })()`);
    if (!rect) throw new Error(`node ${nodeId} not in DOM`);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    await delay(400);
    if (!(await evaluate(`!!document.querySelector('[role="dialog"]')`))) {
      await evaluate(`(() => { const el = document.querySelector('.react-flow__node[data-id="${nodeId}"]'); if (!el) return false; const r = el.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + 28; const base = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true }; el.dispatchEvent(new PointerEvent('pointerdown', base)); el.dispatchEvent(new MouseEvent('mousedown', base)); el.dispatchEvent(new PointerEvent('pointerup', { ...base, buttons: 0 })); el.dispatchEvent(new MouseEvent('mouseup', { ...base, buttons: 0 })); el.dispatchEvent(new MouseEvent('click', { ...base, buttons: 0 })); return true; })()`);
    }
    await waitUntil(() => evaluate(`!!document.querySelector('[role="dialog"]')`), `inspector for ${nodeId}`, 10000, 200);
    await delay(350);
    return rect;
  }

  async function typeInTextarea(selectorIndex, chars) {
    return await evaluateJson(`(async () => {
      const dialog = document.querySelector('[role="dialog"]');
      const areas = dialog ? Array.from(dialog.querySelectorAll('textarea')) : [];
      const ta = areas[${selectorIndex}];
      if (!ta) return { error: 'no textarea', count: areas.length };
      ta.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      window.__perfLong = [];
      const durations = []; let base = ta.value;
      for (const ch of ${JSON.stringify(chars)}) {
        const t = performance.now();
        setter.call(ta, ta.value + ch);
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        durations.push(performance.now() - t);
      }
      await new Promise((r) => setTimeout(r, 250));
      const sorted = durations.slice().sort((a,b)=>a-b);
      return { chars: durations.length, avg: durations.reduce((a,b)=>a+b,0)/Math.max(1,durations.length), p95: sorted[Math.floor(sorted.length*0.95)] || 0, max: Math.max(...durations, 0), over50: durations.filter(x=>x>50).length, longTasks: window.__perfLong.slice(), valueLength: ta.value.length };
    })()`);
  }

  const promptRect = await selectNode("p-simple-0");
  report.promptSelected = promptRect;
  report.typingPrompt = await typeInTextarea(0, " 性能测试输入：请保持画面流畅与稳定性。".repeat(2));

  if (process.env.NOVAFLOW_BENCH_CAMERA === "1") {
  // Optional camera-inspector checks are covered in detail by camera-check.mjs;
  // opt in here only when the camera cards are guaranteed to be in the viewport.
  // Close the prompt editor and fit the canvas before selecting a camera node,
  // otherwise the floating prompt inspector can cover the camera card.
  await evaluate(`document.querySelector('[role="dialog"] button[title="关闭节点编辑"]')?.click()`);
  await waitUntil(() => evaluate(`!document.querySelector('[role="dialog"]')`), "close prompt inspector", 5000, 200);
  await evaluate(`document.querySelector('.react-flow__controls-fitview')?.click()`);
  await delay(900);
  const cameraRect = await selectNode("cam-0");
  report.cameraSelected = cameraRect;
  await delay(1500);
  report.cameraStage = await evaluateJson(`(() => { const dialog = document.querySelector('[role="dialog"]'); return { canvases: dialog ? dialog.querySelectorAll('canvas').length : 0, controls: dialog ? dialog.querySelectorAll('input[type="number"]').length : 0 }; })()`);
  report.dialogText = await evaluate(`document.querySelector('[role="dialog"]')?.innerText.slice(0, 500) || ''`);
  report.allCanvasCount = await evaluate(`document.querySelectorAll('canvas').length`);
  report.cameraPlay = await evaluateJson(`(async () => {
    const root = document.querySelector('[data-camera-previs="compact"]');
    if (!root) return { error: 'no compact camera' };
    const slider = root.querySelector('input[type="range"]');
    const play = root.querySelector('button[aria-label="播放运镜"]');
    if (!slider || !play) return { error: 'missing controls' };
    const before = Number(slider.value);
    play.click();
    await new Promise((r) => setTimeout(r, 700));
    const during = Number(slider.value);
    const pause = root.querySelector('button[aria-label="暂停运镜"]');
    pause?.click();
    await new Promise((r) => setTimeout(r, 150));
    return { before, during, moved: during !== before, paused: Boolean(pause) };
  })()`);
  // First input in inspector = node name; typing it stresses inspector + 3D stage rerender.
  report.typingCameraName = await evaluateJson(`(async () => {
    const dialog = document.querySelector('[role="dialog"]');
    const input = dialog?.querySelector('input[type="text"], input:not([type])');
    if (!input) return { error: 'no input' };
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    window.__perfLong = [];
    const durations = [];
    for (const ch of " 高清镜头 mv") {
      const t = performance.now();
      setter.call(input, input.value + ch);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      durations.push(performance.now() - t);
    }
    await new Promise((r) => setTimeout(r, 250));
    const sorted = durations.slice().sort((a,b)=>a-b);
    return { chars: durations.length, avg: durations.reduce((a,b)=>a+b,0)/Math.max(1,durations.length), p95: sorted[Math.floor(sorted.length*0.95)] || 0, max: Math.max(...durations, 0), over50: durations.filter(x=>x>50).length, longTasks: window.__perfLong.slice() };
  })()`);
  report.typingCameraDuration = await evaluateJson(`(async () => {
    const dialog = document.querySelector('[role="dialog"]');
    const input = Array.from(dialog?.querySelectorAll('input[type="number"]') || []).find((el) => el.min === '0.5' && el.max === '60');
    if (!input) return { error: 'no duration input' };
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    window.__perfLong = [];
    const durations = [];
    for (const value of ["6", "7", "8", "9", "10", "11", "12"]) {
      const t = performance.now();
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      durations.push(performance.now() - t);
    }
    await new Promise((r) => setTimeout(r, 250));
    const sorted = durations.slice().sort((a,b)=>a-b);
    return { chars: durations.length, avg: durations.reduce((a,b)=>a+b,0)/Math.max(1,durations.length), p95: sorted[Math.floor(sorted.length*0.95)] || 0, max: Math.max(...durations, 0), over50: durations.filter(x=>x>50).length, longTasks: window.__perfLong.slice() };
  })()`);
  }

  const metricsEnd = (await send("Performance.getMetrics")).metrics;
  report.heapMB = Math.round((metricsEnd.find(m=>m.name==='JSHeapUsedSize')?.value||0)/1024/1024);
  report.checks.finalDom = await evaluate(`document.querySelectorAll('.react-flow__node').length`);
  report.ok = true;
  console.log("PERF_BENCH_REPORT " + JSON.stringify(report, null, 2));
  writeFileSync(join(base, "report.json"), JSON.stringify(report, null, 2));
  try { await evaluate("window.close()"); } catch {}
} catch (error) {
  report.error = String(error?.stack || error);
  console.log("PERF_BENCH_REPORT " + JSON.stringify(report, null, 2));
  const logPath = join(userData, "logs", "desktop.log");
  if (existsSync(logPath)) console.error("LOG_TAIL\n" + readFileSync(logPath, "utf8").slice(-2500));
  process.exitCode = 1;
} finally {
  await closeApp();
  try { ws?.close(); } catch {}
  if (process.exitCode === 1) process.exit(1);
}
