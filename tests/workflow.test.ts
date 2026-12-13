import { describe, expect, it } from "vitest";
import {
  GraphSchema,
  createWorkflowGraph,
  executionPlan,
  NODE_DEFINITIONS
} from "@/lib/workflow";

describe("workflow graph", () => {
  it("creates a valid text-to-video template", () => {
    const graph = createWorkflowGraph("text-to-video");
    expect(GraphSchema.parse(graph)).toBeTruthy();
    expect(graph.nodes.map((node) => node.type)).toEqual(["prompt", "video", "output"]);
    expect(executionPlan(graph).map((node) => node.type)).toEqual(["prompt", "video", "output"]);
  });

  it("orders multi-shot dependencies before stitch and output", () => {
    const graph = createWorkflowGraph("multi-shot");
    const order = executionPlan(graph).map((node) => node.id);
    expect(order.indexOf("video-1")).toBeLessThan(order.indexOf("stitch-1"));
    expect(order.indexOf("video-2")).toBeLessThan(order.indexOf("stitch-1"));
    expect(order.indexOf("stitch-1")).toBeLessThan(order.indexOf("output-1"));
  });

  it("rejects cycles", () => {
    const graph = {
      nodes: [
        { id: "a", type: "video", position: { x: 0, y: 0 }, data: { label: "A", config: {} } },
        { id: "b", type: "stitch", position: { x: 0, y: 0 }, data: { label: "B", config: {} } }
      ],
      edges: [
        { id: "ab", source: "a", target: "b", targetHandle: "video", sourceHandle: "video" },
        { id: "ba", source: "b", target: "a", targetHandle: "prompt", sourceHandle: "video" }
      ]
    };
    expect(() => GraphSchema.parse(graph)).toThrow(/cycle/);
  });

  it("allows image and audio output routing", () => {
    const output = NODE_DEFINITIONS.output.inputs.map((port) => port.id);
    expect(output).toContain("video");
    expect(output).toContain("image");
    expect(output).toContain("audio");
  });

  it("creates image generation and 3D camera templates", () => {
    const imageGraph = createWorkflowGraph("image-generation");
    expect(imageGraph.nodes.map((node) => node.type)).toEqual(["prompt", "imageGen", "output"]);
    expect(executionPlan(imageGraph).map((node) => node.type)).toEqual(["prompt", "imageGen", "output"]);

    const cameraGraph = createWorkflowGraph("camera-move");
    expect(cameraGraph.nodes.map((node) => node.type)).toEqual(["prompt", "video", "camera", "output"]);
    expect(executionPlan(cameraGraph).map((node) => node.type)).toEqual(["prompt", "video", "camera", "output"]);
  });

  it("exposes manual audio routing for editing nodes", () => {
    expect(NODE_DEFINITIONS.edit.inputs.map((port) => port.id)).toContain("audio");
    expect(NODE_DEFINITIONS.stitch.inputs.map((port) => port.id)).toContain("audio");
  });
});
