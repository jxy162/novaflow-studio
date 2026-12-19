import {
  AudioLines,
  Camera,
  Clapperboard,
  Film,
  Flag,
  Frame,
  Image,
  ImagePlus,
  ScanLine,
  Scissors,
  Type,
  Workflow,
  type LucideIcon
} from "lucide-react";
import type { WorkflowNodeType } from "@/lib/types";

/**
 * Icon per node type, matching the existing NodePalette / StudioNode visuals.
 * Shared by the batch-add dialog (NodePalette intentionally left untouched by that change).
 */
export const NODE_ICONS: Record<WorkflowNodeType, LucideIcon> = {
  prompt: Type,
  imageInput: ImagePlus,
  imageGen: Image,
  videoInput: Film,
  audioInput: AudioLines,
  video: Clapperboard,
  edit: Scissors,
  camera: Camera,
  stitch: Frame,
  extractFrame: ScanLine,
  output: Flag
};

export function getNodeIcon(type: WorkflowNodeType): LucideIcon {
  return NODE_ICONS[type] ?? Workflow;
}
