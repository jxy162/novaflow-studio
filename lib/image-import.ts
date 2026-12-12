export function parseImageDataUrl(value: string) {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(value.trim());
  if (!match) throw new Error("图片 Data URL 格式不正确");
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length) throw new Error("图片 Data URL 内容为空");
  return { buffer, mimeType: match[1] };
}
