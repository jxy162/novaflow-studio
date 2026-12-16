import { describe, expect, it } from "vitest";
import {
  allowedExtraInputDataTypes,
  createExtraPort,
  changeExtraPortDataType,
  defaultExtraInputDataType,
  GraphSchema,
  createWorkflowGraph,
  executionPlan,
  getNodePorts,
  NODE_DEFINITIONS
} from "@/lib/workflow";

describe("workflow graph", () => {
  it("creates a valid text-to-video template", () => {
    const graph = createWorkflowGraph("text-to-video");
    expect(GraphSchema.parse(graph)).toBeTruthy();
    expect(graph.nodes.map((node) => node.type)).toEqual(["prompt", "video", "output"]);
    expect(executionPlan(graph).map((node) => node.type)).toEqual(["prompt", "video", "output"]);
  });

  it("keeps every built-in template schema-valid with real source handles", () => {
    for (const template of ["text-to-video", "image-to-video", "image-generation", "multi-shot", "camera-move"] as const) {
      const graph = createWorkflowGraph(template);
      expect(() => GraphSchema.parse(graph)).not.toThrow();
      for (const edge of graph.edges) {
        const source = graph.nodes.find((node) => node.id === edge.source);
        expect(source).toBeTruthy();
        expect(NODE_DEFINITIONS[source!.type].outputs.some((port) => port.id === edge.sourceHandle)).toBe(true);
      }
    }
  });

  it("normalizes legacy template source handles instead of rejecting old workflows", () => {
    const legacy = createWorkflowGraph("image-to-video");
    const legacyEdge = legacy.edges.find((edge) => edge.source === "image-1");
    expect(legacyEdge?.sourceHandle).toBe("image");
    legacyEdge!.sourceHandle = "video";
    const parsed = GraphSchema.parse(legacy);
    expect(parsed.edges.find((edge) => edge.source === "image-1")?.sourceHandle).toBe("image");

    const multiShot = createWorkflowGraph("multi-shot");
    const audioEdge = multiShot.edges.find((edge) => edge.source === "audio-1");
    audioEdge!.sourceHandle = "video";
    const parsedMulti = GraphSchema.parse(multiShot);
    expect(parsedMulti.edges.find((edge) => edge.source === "audio-1")?.sourceHandle).toBe("audio");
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

  it("supports adding and retyping extra node ports", () => {
    const extraPorts = { inputs: [] as ReturnType<typeof createExtraPort>[], outputs: [] as ReturnType<typeof createExtraPort>[] };
    const clip = createExtraPort("edit", "inputs", "video", extraPorts);
    const text = createExtraPort("edit", "inputs", "text", { ...extraPorts, inputs: [clip] });
    extraPorts.inputs.push(clip, text);
    const ports = getNodePorts("edit", extraPorts);
    expect(ports.inputs.map((port) => port.id)).toEqual(["video", "audio", clip.id, text.id]);
    expect(clip.id).toBe("in-extra-1");
    expect(text.id).toBe("in-extra-2");
    expect(clip.label).toBe("Clips 2");
    expect(text.label).toBe("Text 2");

    const retyped = changeExtraPortDataType("edit", "inputs", extraPorts, text.id, "audio");
    expect(retyped.find((port) => port.id === text.id)).toMatchObject({ dataType: "audio", label: "Audio 2" });
  });

  it("only opens extra input types that the node can consume", () => {
    expect(allowedExtraInputDataTypes("video")).toEqual(["text"]);
    expect(defaultExtraInputDataType("video")).toBe("text");
    expect(allowedExtraInputDataTypes("edit")).toEqual(["video"]);
    expect(defaultExtraInputDataType("edit")).toBe("video");
    expect(allowedExtraInputDataTypes("output")).toEqual(["video", "image", "audio"]);
    expect(allowedExtraInputDataTypes("camera")).toEqual([]);
    expect(allowedExtraInputDataTypes("prompt")).toEqual([]);
  });

  it("validates edges against base and custom ports", () => {
    const graph = createWorkflowGraph("multi-shot");
    const stitch = graph.nodes.find((node) => node.id === "stitch-1");
    expect(stitch).toBeTruthy();
    stitch!.data.extraPorts = {
      inputs: [{ id: "in-extra-1", label: "Clips 2", dataType: "video" }],
      outputs: [{ id: "out-extra-1", label: "Video 2", dataType: "video" }]
    };
    graph.nodes.push({
      id: "videoInput-1",
      type: "videoInput",
      position: { x: 0, y: 800 },
      data: { label: "额外镜头", config: { assetId: "", url: "" } }
    });
    graph.edges.push(
      { id: "extra-clip", source: "videoInput-1", sourceHandle: "video", target: "stitch-1", targetHandle: "in-extra-1" },
      { id: "extra-out", source: "stitch-1", sourceHandle: "out-extra-1", target: "output-1", targetHandle: "video" }
    );
    expect(GraphSchema.parse(graph)).toBeTruthy();

    expect(() =>
      GraphSchema.parse({ ...graph, edges: [...graph.edges, { id: "missing-in", source: "video-1", target: "stitch-1", targetHandle: "not-a-port" }] })
    ).toThrow(/Unknown input/);
    const repaired = GraphSchema.parse({
      ...graph,
      edges: [...graph.edges, { id: "missing-out", source: "stitch-1", sourceHandle: "not-a-port", target: "output-1", targetHandle: "video" }]
    });
    expect(repaired.edges.find((edge) => edge.id === "missing-out")?.sourceHandle).toBe("video");
    expect(() =>
      GraphSchema.parse({
        ...graph,
        nodes: graph.nodes.map((node) =>
          node.id === "stitch-1"
            ? { ...node, data: { ...node.data, extraPorts: { inputs: [{ id: "video", label: "Duplicate", dataType: "video" }] } } }
            : node
        )
      })
    ).toThrow(/Duplicate input port/);
  });
});
