import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { StorageSettings } from "@/lib/storage";
import {
  cleanupStorageMigrationSources,
  copyStorageMigrationPlan,
  planDesktopStorageMigration,
  rollbackStorageMigrationCopies,
  StorageMigrationError
} from "@/lib/storage-migration";

const roots: string[] = [];

async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), "novaflow-storage-migration-"));
  roots.push(root);
  return root;
}

function settingsFor(mediaRoot: string, generatedDir = join(mediaRoot, "generated"), workflowDir = join(mediaRoot, "workflows")): StorageSettings {
  return {
    mediaRoot,
    generatedDir,
    workflowDir,
    uploadDir: join(mediaRoot, "uploads"),
    thumbnailDir: join(mediaRoot, "thumbnails")
  };
}

async function put(file: string, content: string) {
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, content, "utf8");
}

async function populate(mediaRoot: string, generatedDir = join(mediaRoot, "generated"), workflowDir = join(mediaRoot, "workflows")) {
  await put(join(mediaRoot, "uploads", "clip.txt"), "uploaded-bytes");
  await put(join(mediaRoot, "thumbnails", "thumb.txt"), "thumb-bytes");
  await put(join(generatedDir, "videos", "render.mp4"), "generated-bytes");
  await put(join(generatedDir, "thumbnails", "gen-thumb.jpg"), "generated-thumb");
  await put(join(workflowDir, "My Flow-abc.json"), '{"format":"novaflow-workflow"}');
  await put(join(workflowDir, "nested", "extra.json"), "nested-snapshot");
}

afterEach(async () => {
  while (roots.length) {
    const root = roots.pop() as string;
    await rm(root, { recursive: true, force: true });
  }
});

describe("desktop storage migration planning", () => {
  it("rejects invalid, unchanged, and unsafe targets before touching files", async () => {
    const root = await tempRoot();
    const current = settingsFor(join(root, "media"));
    expect(() =>
      planDesktopStorageMigration(current, { assetRoot: "relative/assets", workflowDir: "/tmp/wf" })
    ).toThrow(/必须是绝对路径/);
    expect(() => planDesktopStorageMigration(current, { assetRoot: current.mediaRoot, workflowDir: current.workflowDir })).toThrow(
      /没有变化/
    );
    expect(() =>
      planDesktopStorageMigration(current, {
        assetRoot: join(current.mediaRoot, "nested-assets"),
        workflowDir: join(root, "workflows")
      })
    ).toThrow(/不能位于当前媒体根目录/);
    expect(() =>
      planDesktopStorageMigration(current, {
        assetRoot: join(root, "assets"),
        workflowDir: join(root, "assets", "workflows")
      })
    ).toThrow(/不能相同或相互包含/);
  });

  it("allows a workflow folder inside the unchanged asset root", async () => {
    const root = await tempRoot();
    const current = settingsFor(join(root, "media"));
    const plan = planDesktopStorageMigration(current, {
      assetRoot: current.mediaRoot,
      workflowDir: join(current.mediaRoot, "new-workflows")
    });
    expect(plan.assetChanged).toBe(false);
    expect(plan.workflowChanged).toBe(true);
    expect(plan.operations.map((operation) => operation.kind)).toEqual(["workflow"]);
    expect(plan.next.workflowDir).toBe(join(current.mediaRoot, "new-workflows"));
  });

  it("moves assets while keeping the nested workflow snapshots when only the asset root changes", async () => {
    const root = await tempRoot();
    const oldRoot = join(root, "old-media");
    const newRoot = join(root, "new-assets");
    const current = settingsFor(oldRoot);
    await populate(oldRoot);
    const plan = planDesktopStorageMigration(current, { assetRoot: newRoot, workflowDir: current.workflowDir });
    expect(plan.assetChanged).toBe(true);
    expect(plan.workflowChanged).toBe(false);
    expect(plan.operations.map((operation) => operation.kind)).toEqual(["uploads", "thumbnails", "generated"]);
    expect(plan.next.workflowDir).toBe(current.workflowDir);
    expect(plan.next.generatedDir).toBe(join(newRoot, "generated"));

    const copied = await copyStorageMigrationPlan(plan);
    expect(copied.files).toHaveLength(4);
    expect(await readFile(join(newRoot, "uploads", "clip.txt"), "utf8")).toBe("uploaded-bytes");
    expect(await readFile(join(newRoot, "thumbnails", "thumb.txt"), "utf8")).toBe("thumb-bytes");
    expect(await readFile(join(newRoot, "generated", "videos", "render.mp4"), "utf8")).toBe("generated-bytes");
    expect(await readFile(join(newRoot, "generated", "thumbnails", "gen-thumb.jpg"), "utf8")).toBe("generated-thumb");
    // Sources still exist until DB commit.
    expect(existsSync(join(oldRoot, "uploads", "clip.txt"))).toBe(true);

    const cleanup = await cleanupStorageMigrationSources(plan, copied);
    expect(cleanup.warnings).toEqual([]);
    expect(existsSync(join(oldRoot, "uploads", "clip.txt"))).toBe(false);
    expect(existsSync(join(oldRoot, "generated", "videos", "render.mp4"))).toBe(false);
    expect(await readFile(join(oldRoot, "workflows", "My Flow-abc.json"), "utf8")).toContain("novaflow-workflow");
    expect(existsSync(join(oldRoot, "uploads"))).toBe(false);
    expect(existsSync(join(oldRoot, "generated"))).toBe(false);
  });

  it("moves only workflow snapshots when only the workflow location changes", async () => {
    const root = await tempRoot();
    const oldRoot = join(root, "media");
    const newWorkflow = join(root, "workflows");
    const current = settingsFor(oldRoot);
    await populate(oldRoot);
    const plan = planDesktopStorageMigration(current, { assetRoot: oldRoot, workflowDir: newWorkflow });
    expect(plan.operations.map((operation) => operation.kind)).toEqual(["workflow"]);
    const copied = await copyStorageMigrationPlan(plan);
    expect(copied.files).toHaveLength(2);
    await cleanupStorageMigrationSources(plan, copied);
    expect(existsSync(join(newWorkflow, "My Flow-abc.json"))).toBe(true);
    expect(existsSync(join(newWorkflow, "nested", "extra.json"))).toBe(true);
    expect(existsSync(join(oldRoot, "workflows", "My Flow-abc.json"))).toBe(false);
    expect(await readFile(join(oldRoot, "uploads", "clip.txt"), "utf8")).toBe("uploaded-bytes");
    expect(await readFile(join(oldRoot, "generated", "videos", "render.mp4"), "utf8")).toBe("generated-bytes");
  });

  it("moves custom generated content into the new asset root and both roots in one plan", async () => {
    const root = await tempRoot();
    const oldRoot = join(root, "old-media");
    const oldGenerated = join(root, "old-renders");
    const oldWorkflow = join(root, "old-workflows");
    const newRoot = join(root, "new-assets");
    const newWorkflow = join(root, "new-workflows");
    const current = settingsFor(oldRoot, oldGenerated, oldWorkflow);
    await populate(oldRoot, oldGenerated, oldWorkflow);

    const plan = planDesktopStorageMigration(current, { assetRoot: newRoot, workflowDir: newWorkflow });
    expect(plan.operations.map((operation) => operation.kind)).toEqual(["uploads", "thumbnails", "generated", "workflow"]);
    expect(plan.next).toMatchObject({
      mediaRoot: newRoot,
      generatedDir: join(newRoot, "generated"),
      workflowDir: newWorkflow
    });
    const copied = await copyStorageMigrationPlan(plan);
    expect(copied.files).toHaveLength(6);
    await cleanupStorageMigrationSources(plan, copied);
    expect(await readFile(join(newRoot, "generated", "videos", "render.mp4"), "utf8")).toBe("generated-bytes");
    expect(await readFile(join(newWorkflow, "nested", "extra.json"), "utf8")).toBe("nested-snapshot");
    expect(existsSync(join(oldRoot, "uploads", "clip.txt"))).toBe(false);
    expect(existsSync(join(oldGenerated, "videos", "render.mp4"))).toBe(false);
    expect(existsSync(join(oldWorkflow, "My Flow-abc.json"))).toBe(false);
  });
});

describe("desktop storage migration file safety", () => {
  it("rejects a non-empty destination without changing the source", async () => {
    const root = await tempRoot();
    const current = settingsFor(join(root, "old-media"));
    const newRoot = join(root, "new-assets");
    await populate(current.mediaRoot);
    await put(join(newRoot, "existing.txt"), "do-not-overwrite");
    const plan = planDesktopStorageMigration(current, { assetRoot: newRoot, workflowDir: current.workflowDir });
    await expect(copyStorageMigrationPlan(plan)).rejects.toMatchObject({ status: 400 });
    expect(existsSync(join(current.mediaRoot, "uploads", "clip.txt"))).toBe(true);
    expect(await readFile(join(newRoot, "existing.txt"), "utf8")).toBe("do-not-overwrite");
    expect(await readdir(newRoot)).toEqual(["existing.txt"]);
  });

  it("rolls back copied files and keeps all sources when a copy fails midway", async () => {
    const root = await tempRoot();
    const current = settingsFor(join(root, "old-media"));
    const newRoot = join(root, "new-assets");
    const newWorkflow = join(root, "new-workflows");
    await populate(current.mediaRoot);
    const plan = planDesktopStorageMigration(current, { assetRoot: newRoot, workflowDir: newWorkflow });
    let copies = 0;
    await expect(
      copyStorageMigrationPlan(plan, {
        onBeforeCopyFile: (_file, index) => {
          copies += 1;
          if (index === 2) throw new Error("simulated disk failure");
        }
      })
    ).rejects.toThrow("simulated disk failure");
    expect(copies).toBe(3);
    expect(existsSync(newRoot)).toBe(false);
    expect(existsSync(newWorkflow)).toBe(false);
    expect(await readFile(join(current.mediaRoot, "uploads", "clip.txt"), "utf8")).toBe("uploaded-bytes");
    expect(await readFile(join(current.workflowDir, "My Flow-abc.json"), "utf8")).toContain("novaflow-workflow");
  });

  it("rolls back a completed copy set while preserving an already-existing empty destination folder", async () => {
    const root = await tempRoot();
    const current = settingsFor(join(root, "old-media"));
    const newRoot = join(root, "new-assets");
    await populate(current.mediaRoot);
    await mkdir(newRoot, { recursive: true });
    const plan = planDesktopStorageMigration(current, { assetRoot: newRoot, workflowDir: current.workflowDir });
    const copied = await copyStorageMigrationPlan(plan);
    expect((await readdir(join(newRoot, "uploads"))).length).toBe(1);
    await rollbackStorageMigrationCopies(copied);
    expect(existsSync(newRoot)).toBe(true);
    expect(await readdir(newRoot)).toEqual([]);
    expect(await readFile(join(current.mediaRoot, "uploads", "clip.txt"), "utf8")).toBe("uploaded-bytes");
  });

  it("refuses unsupported nested generated/workflow configurations instead of risking files", async () => {
    const root = await tempRoot();
    const media = join(root, "media");
    // generated content contains the workflow directory
    const current = settingsFor(media, join(media, "generated"), join(media, "generated", "workflows"));
    expect(() =>
      planDesktopStorageMigration(current, { assetRoot: join(root, "new-assets"), workflowDir: current.workflowDir })
    ).toThrow(StorageMigrationError);
    // generated directory equals media root
    const equal = settingsFor(media, media, join(media, "workflows"));
    expect(() =>
      planDesktopStorageMigration(equal, { assetRoot: join(root, "other-assets"), workflowDir: equal.workflowDir })
    ).toThrow(StorageMigrationError);
  });
});
