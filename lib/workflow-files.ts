import { mkdir, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { getStorageSettings } from "./storage";
import type { WorkflowGraph } from "./types";

export type WorkflowSnapshot = {
  id: string;
  name: string;
  description: string;
  graph: WorkflowGraph;
  version: number;
  teamId?: string | null;
  createdBy?: string | null;
  updatedBy?: string | null;
  updatedAt?: string | null;
};

function safeName(value: string) {
  return value.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "workflow";
}

export async function writeWorkflowSnapshot(snapshot: WorkflowSnapshot) {
  const settings = await getStorageSettings();
  await mkdir(settings.workflowDir, { recursive: true });
  const file = resolve(settings.workflowDir, `${safeName(snapshot.name)}-${snapshot.id}.json`);
  const temp = `${file}.tmp`;
  const payload = {
    format: "novaflow-workflow",
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    id: snapshot.id,
    name: snapshot.name,
    description: snapshot.description,
    version: snapshot.version,
    teamId: snapshot.teamId ?? null,
    createdBy: snapshot.createdBy ?? null,
    updatedBy: snapshot.updatedBy ?? null,
    updatedAt: snapshot.updatedAt ?? null,
    graph: snapshot.graph
  };
  await writeFile(temp, JSON.stringify(payload, null, 2), "utf8");
  await rename(temp, file);
  return file;
}