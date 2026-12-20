// Small tonemapped previews of the skies under public/hdri, for the menu that picks the light the 3D model is
// looked at in: the whole panorama, Reinhard-mapped and gamma-encoded, just enough to tell sky from ground.
// Reads Radiance .hdr itself (flat RGBE, or the run-length form a scanline may use), so no HDR tool is needed.
// Usage: node scripts/render-hdri-thumbs.mjs public/hdri
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import sharp from "sharp";

function readHdr(path) {
  const buffer = readFileSync(path);
  let offset = 0;
  const line = () => { const end = buffer.indexOf(10, offset); const text = buffer.subarray(offset, end).toString("latin1"); offset = end + 1; return text; };
  let text;
  do { text = line(); } while (text.trim() !== "");
  const match = line().match(/^[+-]Y (\d+) [+-]X (\d+)/);
  if (!match) throw new Error(`${path}: no image size in the header`);
  const height = Number(match[1]), width = Number(match[2]);
  const pixels = new Float32Array(width * height * 3);
  const coded = buffer[offset] === 2 && buffer[offset + 1] === 2 && !(buffer[offset + 2] & 0x80);
  let at = offset;
  for (let y = 0; y < height; y++) {
    const plane = new Uint8Array(width * 4);
    if (coded) {
      at += 4;
      let pointer = 0;
      while (pointer < plane.length) {
        let count = buffer[at++];
        const run = count > 128;
        if (run) count -= 128;
        if (run) { plane.fill(buffer[at++], pointer, pointer + count); pointer += count; }
        else { plane.set(buffer.subarray(at, at + count), pointer); pointer += count; at += count; }
      }
    } else {
      for (let x = 0; x < width; x++) { plane[x] = buffer[at]; plane[width + x] = buffer[at + 1]; plane[2 * width + x] = buffer[at + 2]; plane[3 * width + x] = buffer[at + 3]; at += 4; }
    }
    for (let x = 0; x < width; x++) {
      const exponent = plane[3 * width + x];
      const scale = exponent ? 2 ** (exponent - 136) : 0;
      const out = (y * width + x) * 3;
      pixels[out] = plane[x] * scale; pixels[out + 1] = plane[width + x] * scale; pixels[out + 2] = plane[2 * width + x] * scale;
    }
  }
  return { width, height, pixels };
}

const [dir] = process.argv.slice(2);
if (!dir) { console.error("usage: node scripts/render-hdri-thumbs.mjs <dir with .hdr files>"); process.exit(1); }
const WIDTH = 96, HEIGHT = 48;
for (const file of readdirSync(dir).filter(name => name.endsWith(".hdr"))) {
  const { width, height, pixels } = readHdr(join(dir, file));
  const out = Buffer.alloc(WIDTH * HEIGHT * 3);
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
    const sums = [0, 0, 0];
    let count = 0;
    for (let sy = Math.floor(y * height / HEIGHT); sy < Math.floor((y + 1) * height / HEIGHT); sy += 2) {
      for (let sx = Math.floor(x * width / WIDTH); sx < Math.floor((x + 1) * width / WIDTH); sx += 2) {
        const index = (sy * width + sx) * 3;
        for (let c = 0; c < 3; c++) sums[c] += pixels[index + c] / (1 + pixels[index + c]);
        count++;
      }
    }
    for (let c = 0; c < 3; c++) out[(y * WIDTH + x) * 3 + c] = Math.round(255 * (sums[c] / count) ** (1 / 2.2));
  }
  // kloofendal_overcast_1k.hdr -> kloofendal_overcast-thumb.jpg, the name src/environments.ts points at.
  const name = basename(file, ".hdr").replace(/_1k$/, "") + "-thumb.jpg";
  await sharp(out, { raw: { width: WIDTH, height: HEIGHT, channels: 3 } }).jpeg({ quality: 84 }).toFile(join(dir, name));
  console.log("written", name);
}
