import sharp from "sharp";

// The image model always answers with a square. A square source fills it; a non-square source keeps its own
// region on top at full width and the model continues the texture below. That region follows the source but
// drifts vertically by a fraction of a percent. This module measures the drift, checks that the edit still
// follows the source's structure, and puts the edit back on the source's pixel grid so the package's own
// normal, roughness, height and AO maps can be reused.

const ANALYSIS_WIDTH = 1024;
const SIGMA = 3;
const BANDS = 8;
const ROW_SHIFT = 16;
const COLUMN_SHIFT = 3;
// Below this the edit no longer follows the source's structure, so its original maps must not be reused.
// Measured at this scale: colour-only edits 0.6–0.9, material changes 0.0–0.1.
const MIN_CORRELATION = 0.4;
const STRUCTURE_CHANGED = "这次修改改变了画面结构，原贴图不能沿用。请改用「整套 PBR」，或把指令限定为只改颜色。";
const WIDTH_CHANGED = "改图结果和原图的横向比例对不上，无法沿用原贴图。";

async function highpass(input, width, height) {
  const { data } = await sharp(input).resize(width, height, { fit: "fill" }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const radius = Math.ceil(SIGMA * 3);
  const kernel = Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * SIGMA ** 2)));
  const total = kernel.reduce((sum, value) => sum + value, 0);
  const blur = new Float64Array(width * height), next = new Float64Array(width * height), out = new Float64Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += data[y * width + Math.min(width - 1, Math.max(0, x + k))] * kernel[k + radius];
    blur[y * width + x] = sum / total;
  }
  for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += blur[Math.min(height - 1, Math.max(0, y + k)) * width + x] * kernel[k + radius];
    next[y * width + x] = sum / total;
  }
  for (let i = 0; i < out.length; i++) out[i] = data[i] - next[i];
  return { values: out, width, height };
}

// Correlation of source rows y0..y1 with the edit moved by (dx, dy); null when too little overlaps.
function correlation(source, edit, x0, x1, y0, y1, dx, dy) {
  let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
  for (let y = y0; y < y1; y++) {
    const row = y + dy;
    if (row < 0 || row >= edit.height) continue;
    for (let x = x0; x < x1; x++) {
      const column = x + dx;
      if (column < 0 || column >= edit.width) continue;
      const a = source.values[y * source.width + x], b = edit.values[row * edit.width + column];
      sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; n++;
    }
  }
  if (n < 500) return null;
  return (sab - sa * sb / n) / Math.sqrt((saa - sa * sa / n) * (sbb - sb * sb / n));
}

function bestColumnShift(source, edit, x0, x1, y0, y1, dy) {
  let best = { r: -2, dx: 0 };
  for (let dx = -COLUMN_SHIFT; dx <= COLUMN_SHIFT; dx++) {
    const r = correlation(source, edit, x0, x1, y0, y1, dx, dy);
    if (r !== null && r > best.r) best = { r, dx };
  }
  return best;
}

const median = values => values.toSorted((a, b) => a - b)[values.length >> 1];

// Straight line dy = offset + stretch * y through the bands that still match the source.
function fit(bands) {
  if (bands.length < 2) return { stretch: 0, offset: bands.length ? bands[0].dy : 0 };
  const n = bands.length, sx = bands.reduce((sum, band) => sum + band.y, 0), sy = bands.reduce((sum, band) => sum + band.dy, 0);
  const sxx = bands.reduce((sum, band) => sum + band.y * band.y, 0), sxy = bands.reduce((sum, band) => sum + band.y * band.dy, 0);
  const denominator = n * sxx - sx * sx;
  if (!denominator) return { stretch: 0, offset: sy / n };
  const stretch = (n * sxy - sx * sy) / denominator;
  return { stretch, offset: (sy - stretch * sx) / n };
}

export async function measureAlignment(sourcePath, editPath) {
  const [source, edit] = await Promise.all([sharp(sourcePath).metadata(), sharp(editPath).metadata()]);
  // The source's width spans the full width of the edit; everything is compared at a common working width.
  const width = Math.min(ANALYSIS_WIDTH, edit.width);
  const [a, b] = await Promise.all([
    highpass(sourcePath, width, Math.max(64, Math.round(width * source.height / source.width))),
    highpass(editPath, width, Math.round(width * edit.height / edit.width)),
  ]);
  const bands = [];
  const count = Math.min(BANDS, Math.floor(a.height / 32));
  for (let index = 0; index < count; index++) {
    const y0 = Math.floor(a.height * index / count), y1 = Math.floor(a.height * (index + 1) / count);
    let best = { r: -2, dy: 0, dxLeft: 0, dxRight: 0 };
    for (let dy = -ROW_SHIFT; dy <= ROW_SHIFT; dy++) {
      // Left and right halves are matched separately: a difference between them means the width was scaled too.
      const left = bestColumnShift(a, b, 0, a.width >> 1, y0, y1, dy);
      const right = bestColumnShift(a, b, a.width >> 1, a.width, y0, y1, dy);
      const r = correlation(a, b, 0, a.width, y0, y1, Math.round((left.dx + right.dx) / 2), dy);
      if (r !== null && r > best.r) best = { r, dy, dxLeft: left.dx, dxRight: right.dx };
    }
    bands.push({ y: (y0 + y1) / 2, ...best });
  }
  const matching = bands.filter(band => band.r >= MIN_CORRELATION);
  const correlationScore = median(bands.map(band => band.r));
  const { stretch, offset } = fit(matching);
  const dxLeft = median(bands.map(band => band.dxLeft)), dxRight = median(bands.map(band => band.dxRight));
  const reason = matching.length < 3 || correlationScore < MIN_CORRELATION ? STRUCTURE_CHANGED
    : Math.abs(dxLeft) > 2 || Math.abs(dxRight) > 2 || Math.abs(dxLeft - dxRight) > 2 ? WIDTH_CHANGED : null;
  return {
    ok: !reason, reason, stretch, offset, correlation: correlationScore,
    // Where the source's own region sits in the edit, in the edit's pixels.
    region: {
      left: 0, width: edit.width, top: Math.max(0, Math.round(offset * edit.width / width)),
      height: Math.round(source.height * edit.width / source.width * (1 + stretch)),
    },
  };
}

// Writes the edit cropped and rescaled back to the source's pixel size. Returns the PNG buffer.
export async function alignToSource(sourcePath, editPath) {
  const measure = await measureAlignment(sourcePath, editPath);
  if (!measure.ok) throw Object.assign(new Error(measure.reason), { terminal: true, alignment: measure });
  const source = await sharp(sourcePath).metadata(), edit = await sharp(editPath).metadata();
  const height = Math.min(measure.region.height, edit.height - measure.region.top);
  let cropped = await sharp(editPath).extract({ left: 0, top: measure.region.top, width: edit.width, height }).png().toBuffer();
  // A stretched square source runs past the bottom edge by a few rows; mirror what is there rather than rescale.
  if (height < measure.region.height) {
    cropped = await sharp(cropped).extend({ bottom: measure.region.height - height, extendWith: "mirror" }).png().toBuffer();
  }
  const png = await sharp(cropped).resize(source.width, source.height, { fit: "fill" }).removeAlpha().png().toBuffer();
  return { png, measure };
}
