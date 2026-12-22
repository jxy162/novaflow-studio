import type { WhiteModelLayout } from "./character";

// A schematic top-down guide. No user text is interpolated into the SVG.
export function blockingGuide(layout: WhiteModelLayout) {
  const { camera, placements, props } = layout;
  const width = 960,
    height = 640;
  const x = (v: number) => 40 + v * 8.8;
  const y = (v: number) => 40 + v * 5.6;
  const labels: string[] = [];
  const symbols = [
    '<rect width="960" height="640" fill="#edf1f0"/><rect x="40" y="40" width="880" height="560" fill="white" stroke="#afbeba"/>',
    `<g transform="translate(${x(camera.x)},${y(camera.y)}) rotate(${camera.rotation})"><path d="M0 0 L${-Math.tan((camera.fov * Math.PI) / 360) * 225} -225 H${Math.tan((camera.fov * Math.PI) / 360) * 225}Z" fill="#cae8e7" opacity=".6"/><path d="M0 -20 L16 10 H-16Z" fill="#203e48"/></g>`
  ];
  const marker = (cx: number, cy: number, number: number, person: boolean, angle: number) => {
    const shape = person
      ? `<circle r="22" fill="#156c84"/><path transform="rotate(${angle})" d="M0 -34 L-9 -22 H9Z" fill="#156c84"/>`
      : '<rect x="-17" y="-17" width="34" height="34" rx="5" fill="#98602f"/>';
    symbols.push(
      `<g transform="translate(${x(cx)},${y(cy)})">${shape}<text y="6" text-anchor="middle" font-size="18" fill="white">${number}</text></g>`
    );
  };
  props.forEach((p, i) => {
    marker(p.x, p.y, i + 1, false, 0);
    labels.push("方块" + (i + 1) + "=" + p.label);
  });
  placements.forEach((p, i) => {
    marker(p.x, p.y, i + 1, true, p.facing);
    labels.push("圆点" + (i + 1) + "=" + p.characterName + "（" + p.pose + "）");
  });
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${symbols.join("")}</svg>`,
    description:
      "俯视白模，仅用于空间约束，三角为机位，箭头为朝向。" + labels.join("，") + "。不得在成片绘制图例。"
  };
}
