// Render a tileable texture as a lit material sphere on a transparent background, for the Home page cases.
// Software ray cast: no WebGL, so every visitor sees the same image. Relief comes from the texture's own
// shading (a height map is derived from its luminance), the same way for the source and for the result.
// Usage: node scripts/render-case-spheres.mjs <out dir> <name=texture>...
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const [outDir, ...specs] = process.argv.slice(2);
const SIZE = 800;          // output edge in px
const SS = 2;              // supersampling factor
const TEX = 1024;          // texture is resampled to this edge before sampling
const REPEAT_U = 2;        // tiles around the sphere; pole to pole is one tile
const RELIEF = 0.75;       // how strongly the derived height map tilts the normal
const SHOULDER = 0.8;      // linear light from here on is compressed towards white instead of clipping
const KEY = unit([-0.42, 0.78, 0.62]), FILL = unit([0.85, 0.12, 0.45]), VIEW = [0, 0, 1];

function unit(v) { const l = Math.hypot(...v); return v.map(n => n / l); }
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const toLinear = c => Math.pow(c / 255, 2.2);
const toSrgb = c => Math.round(255 * Math.pow(Math.min(1, Math.max(0, c)), 1 / 2.2));

function blur(values, width, height, sigma) {
  const radius = Math.ceil(sigma * 3), kernel = [];
  for (let k = -radius; k <= radius; k++) kernel.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  const total = kernel.reduce((a, b) => a + b, 0);
  const pass = (input, horizontal) => {
    const out = new Float32Array(input.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        // Textures are tileable, so the blur wraps.
        const sx = horizontal ? (x + k + width) % width : x, sy = horizontal ? y : (y + k + height) % height;
        sum += input[sy * width + sx] * kernel[k + radius];
      }
      out[y * width + x] = sum / total;
    }
    return out;
  };
  return pass(pass(values, true), false);
}

async function loadTexture(file) {
  const { data } = await sharp(file).resize(TEX, TEX, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const luminance = new Float32Array(TEX * TEX);
  for (let i = 0; i < luminance.length; i++) luminance[i] = 0.2126 * data[i * 3] + 0.7152 * data[i * 3 + 1] + 0.0722 * data[i * 3 + 2];
  // Height from shading: the mid-scale part of the luminance. Large colour patches (moss, stains) are left out
  // so they read as colour, not as dents.
  const fine = blur(luminance, TEX, TEX, 1.6), coarse = blur(luminance, TEX, TEX, 18);
  const height = new Float32Array(TEX * TEX);
  for (let i = 0; i < height.length; i++) height[i] = fine[i] - coarse[i];
  const slopeX = new Float32Array(TEX * TEX), slopeY = new Float32Array(TEX * TEX);
  let energy = 0;
  for (let y = 0; y < TEX; y++) for (let x = 0; x < TEX; x++) {
    const gx = height[y * TEX + (x + 1) % TEX] - height[y * TEX + (x - 1 + TEX) % TEX];
    const gy = height[((y + 1) % TEX) * TEX + x] - height[((y - 1 + TEX) % TEX) * TEX + x];
    slopeX[y * TEX + x] = gx; slopeY[y * TEX + x] = gy; energy += gx * gx + gy * gy;
  }
  // Scaled so every texture gets a comparable relief, whatever its contrast.
  const scale = 0.9 / Math.sqrt(energy / (TEX * TEX));
  for (let i = 0; i < slopeX.length; i++) { slopeX[i] *= scale; slopeY[i] *= scale; }
  // Near the poles every longitude meets and the texture pinches into noise; a blurred copy is blended in there.
  const { data: low } = await sharp(file).resize(128, 128, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, slopeX, slopeY, low };
}

// Bilinear sample with wrap; field 0..2 reads colour, 3 reads slopeX, 4 reads slopeY.
function sample(texture, u, v, field) {
  const x = ((u % 1) + 1) % 1 * TEX, y = ((v % 1) + 1) % 1 * TEX;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, x1 = (x0 + 1) % TEX, y1 = (y0 + 1) % TEX;
  const at = (xx, yy) => field < 3 ? toLinear(texture.data[(yy * TEX + xx) * 3 + field]) : field === 3 ? texture.slopeX[yy * TEX + xx] : texture.slopeY[yy * TEX + xx];
  return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
}

function sampleLow(texture, u, v, channel) {
  const x = ((u % 1) + 1) % 1 * 128, y = ((v % 1) + 1) % 1 * 128;
  const x0 = Math.floor(x) % 128, y0 = Math.floor(y) % 128, fx = x - Math.floor(x), fy = y - Math.floor(y), x1 = (x0 + 1) % 128, y1 = (y0 + 1) % 128;
  const at = (xx, yy) => toLinear(texture.low[(yy * 128 + xx) * 3 + channel]);
  return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
}

function shade(texture, x, y) {
  const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
  const normal = [x, y, z];
  // Globe mapping: longitude around, latitude pole to pole, so horizontal features wrap like strata.
  const phi = Math.asin(Math.max(-1, Math.min(1, y))), theta = Math.atan2(x, z);
  const u = theta / (2 * Math.PI) + 0.5, v = phi / Math.PI + 0.5;
  const cf = Math.cos(phi), st = Math.sin(theta), ct = Math.cos(theta), sf = Math.sin(phi);
  const tangent = [cf * ct, 0, -cf * st], bitangent = [-sf * st, cf, -sf * ct];
  const du = u * REPEAT_U, dv = 1 - v;
  const t = Math.min(1, Math.max(0, (Math.abs(phi) - 1.19) / 0.28));
  const cap = t * t * (3 - 2 * t);        // 0 up to 68° of latitude, 1 from 84° on
  let nx = sample(texture, du, dv, 3) * RELIEF * (1 - cap), ny = -sample(texture, du, dv, 4) * RELIEF * (1 - cap);
  // Deep seams would otherwise turn into sparkles of highlight.
  const tilt = Math.hypot(nx, ny);
  if (tilt > 0.8) { nx *= 0.8 / tilt; ny *= 0.8 / tilt; }
  let n = [
    tangent[0] * nx + bitangent[0] * ny + normal[0],
    tangent[1] * nx + bitangent[1] * ny + normal[1],
    tangent[2] * nx + bitangent[2] * ny + normal[2],
  ];
  const length = Math.hypot(...n); n = n.map(c => c / length);
  // Soft key light with a little wrap, a dim fill and a small highlight. The ambient light fades towards the
  // silhouette, as it does on a ball standing in open space, so the edge settles instead of glowing: a pale rim
  // added there once read as a white ring around every ball.
  const diffuse = Math.max(0, (dot(n, KEY) + 0.25) / 1.25) * 1.08 + Math.max(0, dot(n, FILL)) * 0.3 + 0.22 * (0.4 + 0.6 * Math.sqrt(z));
  const half = unit([KEY[0], KEY[1], KEY[2] + 1]);
  const specular = Math.pow(Math.max(0, dot(n, half)), 60) * 0.08;
  return [0, 1, 2].map(channel => (sample(texture, du, dv, channel) * (1 - cap) + sampleLow(texture, du, dv, channel) * cap) * diffuse * 1.28 + specular);
}

mkdirSync(outDir, { recursive: true });
for (const spec of specs) {
  const [name, file] = spec.split("=");
  const texture = await loadTexture(file);
  const edge = SIZE * SS, extent = 1.06, step = (2 * extent) / edge;
  const pixels = Buffer.alloc(SIZE * SIZE * 4);
  for (let py = 0; py < SIZE; py++) for (let px = 0; px < SIZE; px++) {
    let r = 0, g = 0, b = 0, hits = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const x = -extent + (px * SS + sx + 0.5) * step, y = extent - (py * SS + sy + 0.5) * step;
      if (x * x + y * y > 1) continue;
      const [lr, lg, lb] = shade(texture, x, y);
      r += lr; g += lg; b += lb; hits++;
    }
    const index = (py * SIZE + px) * 4;
    if (hits) {
      // A gentle shoulder keeps highlights from clipping. It is continuous at SHOULDER: a curve that restarted
      // below it turned the pixels sitting right on the threshold into black and coloured specks.
      const tone = c => { const v = c / hits; return toSrgb(v <= SHOULDER ? v : SHOULDER + (1 - SHOULDER) * (1 - Math.exp((SHOULDER - v) / (1 - SHOULDER)))); };
      pixels[index] = tone(r); pixels[index + 1] = tone(g); pixels[index + 2] = tone(b);
    }
    pixels[index + 3] = Math.round(255 * hits / (SS * SS));
  }
  const output = join(outDir, `${name}.webp`);
  await sharp(pixels, { raw: { width: SIZE, height: SIZE, channels: 4 } }).webp({ quality: 86, alphaQuality: 92, effort: 6 }).toFile(output);
  console.log(`${name}: ${output}`);
}
