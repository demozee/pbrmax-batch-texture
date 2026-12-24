import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
import { maxPixels } from "./limits.mjs";

export async function demoEdit(source, prompt) {
  const hash = createHash("sha256").update(prompt).digest();
  await delay(400);
  return sharp(source, { limitInputPixels: maxPixels }).rotate()
    .resize({ width: 768, height: 768, fit: "inside", withoutEnlargement: true })
    .removeAlpha().modulate({ hue: hash[0] % 120 - 60, saturation: 0.85 }).png().toBuffer();
}

export async function demoMaps(edited) {
  const { data, info: { width, height } } = await sharp(edited)
    .toColourspace("b-w").raw().toBuffer({ resolveWithObject: true });
  const count = width * height;
  const normals = Buffer.alloc(count * 3);
  const roughness = Buffer.alloc(count);
  const ao = Buffer.alloc(count);
  const sample = (x, y) => data[((y + height) % height) * width + ((x + width) % width)] / 255;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const dx = sample(x - 1, y) - sample(x + 1, y);
      const dy = sample(x, y - 1) - sample(x, y + 1);
      const length = Math.hypot(dx, dy, 1);
      normals[index * 3] = Math.round((0.5 + dx / length / 2) * 255);
      normals[index * 3 + 1] = Math.round((0.5 + dy / length / 2) * 255);
      normals[index * 3 + 2] = Math.round((0.5 + 1 / length / 2) * 255);
      roughness[index] = 105 + Math.round(data[index] * 0.4);
      ao[index] = 155 + Math.round(data[index] * 0.38);
    }
  }
  const encode = (pixels, channels) => sharp(pixels, { raw: { width, height, channels } });
  const [normalPng, heightPng, roughnessPng, aoPng] = await Promise.all([
    encode(normals, 3).png().toBuffer(),
    encode(data, 1).toColourspace("grey16").png().toBuffer(),
    encode(roughness, 1).toColourspace("b-w").png().toBuffer(),
    encode(ao, 1).toColourspace("b-w").png().toBuffer(),
  ]);
  await delay(400);
  return { basecolor: edited, normal: normalPng, height: heightPng, roughness: roughnessPng, ao: aoPng };
}
