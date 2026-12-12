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

  it("allows image output routing", () => {
    const output = NODE_DEFINITIONS.output.inputs.map((port) => port.id);
    expect(output).toContain("video");
    expect(output).toContain("image");
  });
});
