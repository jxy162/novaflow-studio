import sharp from "sharp";
import pngToIco from "png-to-ico";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const sourcePath = resolve(root, "public/brand-mark.svg");
const svg = readFileSync(sourcePath);
const svgText = svg.toString("utf8");

const icoSizes = [16, 20, 24, 30, 32, 40, 48, 64, 96, 128, 256];
const pngFiles = [
  { size: 180, path: "public/apple-touch-icon.png" },
  { size: 192, path: "public/icon-192.png" },
  { size: 512, path: "public/icon-512.png" },
  { size: 512, path: "build/icon.png" },
  { size: 1024, path: "build/icon-1024.png" }
];

mkdirSync(resolve(root, "build"), { recursive: true });
mkdirSync(resolve(root, "public"), { recursive: true });

// One artwork, every surface. Keep the SVG used by the app and the Windows icon byte-identical.
writeFileSync(resolve(root, "public/favicon.svg"), svgText);
writeFileSync(resolve(root, "build/icon.svg"), svgText);

for (const { size, path } of pngFiles) {
  const buffer = await sharp(svg, { density: 384 }).resize(size, size, { fit: "contain" }).png().toBuffer();
  writeFileSync(resolve(root, path), buffer);
}

const icoBuffers = [];
for (const size of icoSizes) {
  const buffer = await sharp(svg, { density: 384 }).resize(size, size, { fit: "contain" }).png().toBuffer();
  icoBuffers.push(buffer);
  writeFileSync(resolve(root, `build/icon-${size}.png`), buffer);
}
writeFileSync(resolve(root, "build/icon.ico"), await pngToIco(icoBuffers));

console.log(`Generated unified brand icons (${icoSizes.join(", ")} px) from public/brand-mark.svg`);
