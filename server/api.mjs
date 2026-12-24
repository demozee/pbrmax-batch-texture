import { copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { basename, resolve, join } from "node:path";
import JSZip from "jszip";
import sharp from "sharp";
import { EntryTooLarge, openZip } from "./zipfile.mjs";
import { maxPixels } from "./limits.mjs";
import { createProviders } from "./providers.mjs";
import { demoEdit, demoMaps } from "./demo.mjs";
import { alignToSource } from "./align.mjs";
import { exportNames, isoTime, mapName, product, projectToken, resolutionLabel, safeName, timeToken, uniqueName } from "./naming.mjs";

const types = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" };
const mb = 1024 * 1024;
// An 8K map is 67 million pixels and, as a PNG, around 100 MB; a package of nine of them still fits in 1 GB.
const maxImageBytes = 256 * mb;
const maxZipBytes = 1024 * mb;
const maxZipImages = 60;
// What the refusal of a picture beyond 8K says.
const tooManyPixels = "图片超过 8K（8192 × 8192）的像素上限";
// Projects taken in one download. Their ids travel in the address, which servers cut off somewhere above this.
const maxBatchProjects = 300;
const mapIds = ["basecolor", "normal", "height", "roughness", "ao"];
// 混合 PBR: Tatami regenerates these from the edit; the package's other maps are kept as they are.
const hybridMaps = ["basecolor", "roughness"];
// Which map of its package an auxiliary image is, by the word in its name. Packed maps (ORM, ARM…) have no single answer.
function sourceMapId(token) {
  // "_" counts as a word character in \w, so the bounds around "ao" are spelled out.
  return /ambient|(?<![a-z0-9])ao(?![a-z0-9])/i.test(token) ? "ao"
    : /normal|nrm|norm/i.test(token) ? "normal"
    : /rough/i.test(token) ? "roughness"
    : /height|displa|disp|bump/i.test(token) ? "height"
    : /metal/i.test(token) ? "metallic"
    : /spec/i.test(token) ? "specular"
    : /gloss/i.test(token) ? "gloss"
    : /cavity/i.test(token) ? "cavity"
    : /opac|alpha|mask/i.test(token) ? "opacity" : null;
}
const sourceLicenses = ["CC0-1.0", "Quixel Content License", "Other"];
const mapChannel = /(?:^|[._\-\s])(?:base[._\-\s]*colou?r|albedo|diffuse|colou?r|(?<aux>ao|ambient[._\-\s]*occlusion|normals?(?:[._\-\s]?(?:dx|gl|directx|opengl))?|nrm|norm?|roughness|gloss(?:iness)?|spec(?:ular)?|height|displacement|disp|bump|cavity|metal(?:ness|lic)|opacity|alpha|mask|emissive|emission|translucency|reflectance|orm|arm|rma|occlusionroughnessmetallic|preview|thumbnail|thumb|render))(?=$|[._\-\s])/gi;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

// A size as the refusal that names it says it: 350 MB, 1.07 GB.
function sizeText(bytes) {
  if (bytes < 1024 * mb) return `${Math.max(1, Math.round(bytes / mb))} MB`;
  return `${(bytes / (1024 * mb)).toFixed(bytes < 10 * 1024 * mb ? 2 : 1).replace(/\.?0+$/, "")} GB`;
}

async function readBody(req, limit) {
  const tooLarge = () => new HttpError(413, `文件大小超出上限（最大 ${sizeText(limit)}）`);
  if (Number(req.headers["content-length"]) > limit) throw tooLarge();
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw tooLarge();
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

// A package goes to its file as it arrives: one of several hundred MB is not held in memory whole.
async function storeBody(req, file, limit) {
  const tooLarge = size => new HttpError(413, `ZIP 有 ${sizeText(size)}，超过 ${sizeText(limit)} 上限`);
  const length = Number(req.headers["content-length"]);
  if (length > limit) { req.resume(); throw tooLarge(length); }
  const output = createWriteStream(file);
  let size = 0;
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      if ((size += chunk.length) > limit) throw tooLarge(size);
      if (!output.write(chunk)) await once(output, "drain");
    }
    output.end();
    await once(output, "finish");
  } catch (error) {
    output.destroy();
    rmSync(file, { force: true });
    // What is left of a package that was too large is let through unread, so that the refusal can be answered.
    req.resume();
    throw error;
  }
  return size;
}

function sourceUrl(value) {
  if (!value) return "";
  try {
    const url = new URL(value);
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) {
      return url.href.slice(0, 1500);
    }
  } catch {}
  throw new HttpError(400, "来源链接应为有效的 HTTP 或 HTTPS 地址");
}

function filenameHeader(req, header) {
  try {
    return decodeURIComponent(String(req.headers[header] ?? "")).trim();
  } catch {
    throw new HttpError(400, "无法读取文件名或来源链接");
  }
}

function validFilename(name) {
  return name && name.length <= 250 && !/[\/\\\x00-\x1f]/.test(name);
}

function archiveImage(entry) {
  if (entry.dir) return null;
  const path = entry.name.replaceAll("\\", "/");
  const parts = path.split("/");
  if (parts.some(part => !part || part.startsWith(".") || part === "__MACOSX")
    || /^[a-z]:/i.test(parts[0]) || path.length > 600) return null;
  const name = parts.at(-1);
  if (!validFilename(name) || !/\.(png|jpe?g|webp)$/i.test(name)) return null;
  const stem = name.replace(/\.[^.]+$/, "");
  const channel = [...stem.matchAll(mapChannel)].at(-1);
  // Maps of one material share the start of their file name (and their folder); that is what pairs them with the base color.
  const family = (channel ? stem.slice(0, channel.index) : stem).replace(/[\s._\-]+$/, "").toLowerCase();
  const auxiliary = Boolean(channel?.groups.aux) || parts.slice(0, -1).some(part => {
    const [match] = part.matchAll(mapChannel);
    return match?.[0] === part && Boolean(match.groups.aux);
  });
  return { entry, name, path, auxiliary, family: `${parts.slice(0, -1).join("/")}/${family}`,
    map: channel?.groups.aux ? sourceMapId(channel[0]) : null };
}

// One image out of a package. `limit` is what the import may still take of it: an image beyond the limit is
// named as the one too big on its own when that was what ran out, or as the one that used up the package's.
async function readZipImage(entry, limit) {
  try {
    return await entry.read(limit);
  } catch (error) {
    if (error instanceof EntryTooLarge) {
      throw new HttpError(413, limit === maxImageBytes
        ? `解压后单张贴图超过 ${sizeText(maxImageBytes)} 上限` : `ZIP 中贴图解压后合计超过 ${sizeText(maxZipBytes)} 上限`);
    }
    throw new HttpError(422, "ZIP 内的图片无法解压");
  }
}

// The instruction as the form held it: the main box and the variables chosen under it. It is kept with a project
// that has not run, so the form reopens the way it was left. Only the known keys get through, as short strings.
function briefFields(value) {
  if (!value || typeof value !== "object") return null;
  const vars = value.vars && typeof value.vars === "object" ? value.vars : {};
  const word = (key, max) => (typeof vars[key] === "string" ? vars[key].slice(0, max) : "");
  return {
    text: typeof value.text === "string" ? value.text.slice(0, 2000) : "",
    vars: {
      color: word("color", 40), finish: word("finish", 20), wear: word("wear", 20),
      dirt: Array.isArray(vars.dirt) ? vars.dirt.filter(id => typeof id === "string").slice(0, 12).map(id => id.slice(0, 20)) : [],
      layout: word("layout", 20), layoutText: word("layoutText", 120), style: word("style", 20),
    },
  };
}

export function createBatchApi(env = process.env) {
  const demo = env.PBR_MODE === "demo";
  const dataDir = resolve(env.PBR_DATA_DIR || (demo ? "data/demo" : "data/live"));
  const statePath = join(dataDir, "tasks.json");
  const providers = createProviders(env);
  mkdirSync(dataDir, { recursive: true });
  // A package is written to the inbox while it is being imported; what a stopped server left there is of no use.
  const inbox = join(dataDir, "inbox");
  rmSync(inbox, { recursive: true, force: true });
  // tasks.json became an object when projects were added; an array is a file from before that. A file that cannot be
  // read is put beside the others under a name of its own instead of stopping every start: the textures and the
  // results stay where they are, the list begins empty, and the status says what happened.
  let dataError = null;
  function readState() {
    if (!existsSync(statePath)) return {};
    try {
      const parsed = JSON.parse(readFileSync(statePath, "utf8").replace(/^\uFEFF/, ""));
      if (!parsed || typeof parsed !== "object") throw new Error("内容不是一个记录");
      return parsed;
    } catch (error) {
      const aside = `${statePath}.corrupt-${timeToken(Date.now())}`;
      renameSync(statePath, aside);
      dataError = `数据记录 tasks.json 读不出来（${error.message}），已另存为 ${basename(aside)}。贴图和结果文件都还在数据目录里，项目列表暂时是空的`;
      console.error(`PBRMAX: ${dataError}`);
      return {};
    }
  }
  const stored = readState();
  const tasks = Array.isArray(stored) ? stored : stored.tasks ?? [];
  const projects = Array.isArray(stored) ? [] : stored.projects ?? [];
  let running = false;
  // ComfyUI changes rarely: probe it in the background at most every 15 s so status responses stay fast.
  const comfyProbe = { at: 0, pending: false, result: undefined };
  function probeComfy() {
    if (demo || comfyProbe.pending || Date.now() - comfyProbe.at < 15_000) return;
    comfyProbe.pending = true;
    providers.inspectComfy().then(result => { comfyProbe.result = result; }).finally(() => {
      comfyProbe.pending = false;
      comfyProbe.at = Date.now();
    });
  }

  function save() {
    const temp = `${statePath}.tmp`;
    writeFileSync(temp, JSON.stringify({ tasks, projects }, null, 2));
    renameSync(temp, statePath);
  }

  function update(task, fields) {
    Object.assign(task, fields);
    save();
  }

  const runningStates = ["queued", "editing", "generating"];
  const projectIdPattern = /^[\da-f-]{36}$/;

  function defaultName(time) {
    const pad = value => String(value).padStart(2, "0");
    const date = new Date(time);
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  // A project exists from the moment its first texture is imported; the instruction is filled in later.
  function newProject(fields = {}) {
    const project = { id: randomUUID(), name: defaultName(Date.now()), prompt: "", outputMode: null, fields: null, createdAt: Date.now(), ...fields };
    projects.push(project);
    return project;
  }

  // A project with nothing in it has no reason to exist: it goes with its last texture, or when an import fails.
  function dropProject(projectId) {
    if (!projectId || tasks.some(task => task.projectId === projectId)) return;
    const index = projects.findIndex(item => item.id === projectId);
    if (index < 0) return;
    projects.splice(index, 1);
    save();
  }

  // Deleted work is parked under trash/ instead of being erased, so a slip can be undone by hand.
  function trash(project, own) {
    const folder = join(dataDir, "trash", `${project?.id ?? "unfiled"}-${Date.now()}`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "project.json"), JSON.stringify({ project: project ?? null, tasks: own }, null, 2));
    for (const task of own) {
      const source = join(dataDir, task.id);
      if (existsSync(source)) renameSync(source, join(folder, task.id));
    }
  }

  function taskPath(task, file) {
    return join(dataDir, task.id, file);
  }

  // The header is read without sharp's own pixel limit, so that a picture beyond 8K is told so by name
  // instead of passing for something that is not a picture at all.
  async function pictureInfo(image) {
    return await sharp(image, { limitInputPixels: false }).metadata().catch(() => null);
  }

  async function importImage(image, fields) {
    const info = await pictureInfo(image);
    if (!info || !Object.hasOwn(types, info.format) || (info.pages ?? 1) > 1) {
      throw new HttpError(415, "请选择有效的 PNG、JPG 或 WebP 静态图片");
    }
    if (!info.width || !info.height || info.width * info.height > maxPixels) {
      throw new HttpError(413, tooManyPixels);
    }
    const task = {
      ...fields,
      id: randomUUID(), licenseConfirmation: fields.sourceLicense ? "provided-by-importer" : null,
      format: info.format, width: info.width, height: info.height,
      status: "draft", createdAt: Date.now(), mode: demo ? "demo" : "live",
      model: providers.model, prompt: "", error: null, hasEdited: false, promptId: null,
    };
    mkdirSync(join(dataDir, task.id));
    writeFileSync(taskPath(task, `original.${task.format}`), image);
    tasks.push(task);
    save();
    return publicTask(task);
  }

  // `file` is the package on disk, in the inbox. It is read one image at a time, so that its size is not
  // what the import costs in memory.
  async function importZip(file, fields) {
    const archive = await openZip(file).catch(() => null);
    if (!archive) throw new HttpError(415, "无法打开 ZIP，请检查压缩包是否损坏或加密");
    try {
      const images = archive.entries.map(archiveImage).filter(Boolean);
      const candidates = images.filter(image => !image.auxiliary);
      if (!candidates.length) throw new HttpError(422, "ZIP 中没有可以导入的底色或普通图片");
      if (candidates.length > maxZipImages) throw new HttpError(413, `每个 ZIP 最多可导入 ${maxZipImages} 张贴图`);

      const imported = [];
      const issues = [];
      let left = maxZipBytes;
      let kept = 0;
      // The package's own maps stay with the base color they belong to, so 沿用原贴图 can put them back later.
      const ownMaps = new Map();
      for (const image of images) if (image.map) ownMaps.set(image.family, [...ownMaps.get(image.family) ?? [], image]);
      for (const { entry, name, path, family } of candidates) {
        if (left === 0) {
          issues.push({ path, error: `ZIP 中贴图解压后合计超过 ${sizeText(maxZipBytes)} 上限` });
          continue;
        }
        try {
          const image = await readZipImage(entry, Math.min(maxImageBytes, left));
          left -= image.length;
          const uploaded = await importImage(image, {
            ...fields, name, sourceArchive: fields.name, archiveEntry: path,
          });
          const record = tasks.find(item => item.id === uploaded.id);
          const sourceMaps = {};
          for (const map of ownMaps.get(family) ?? []) {
            if (sourceMaps[map.map] || left === 0) continue;
            try {
              const bytes = await readZipImage(map.entry, Math.min(maxImageBytes, left));
              left -= bytes.length;
              const source = `source-${map.map}.${map.name.split(".").at(-1).toLowerCase()}`;
              writeFileSync(taskPath(record, source), bytes);
              sourceMaps[map.map] = source;
              kept++;
            } catch (error) {
              if (!(error instanceof HttpError)) throw error;
              issues.push({ path: map.path, error: error.message });
            }
          }
          Object.assign(record, { sourceMaps });
          save();
          imported.push(publicTask(record));
        } catch (error) {
          if (!(error instanceof HttpError)) throw error;
          issues.push({ path, error: error.message });
        }
      }
      return { tasks: imported, skipped: images.length - candidates.length, kept, issues };
    } finally {
      await archive.close();
    }
  }

  // The versions of one material, in the order they were made. They are told apart by the id of the first one,
  // which every version keeps, so the material stays one group when a version in the middle is deleted.
  function materialVersions(project) {
    const material = project.material ?? project.id;
    return projects.filter(item => (item.material ?? item.id) === material).toSorted((a, b) => a.createdAt - b.createdAt);
  }

  // A new version of a material: what an earlier version made becomes the input of a project of its own, so
  // the earlier version stays as it was. The versions of one material are numbered in the order they were
  // made, whichever of them each one starts from.
  async function deriveVersion(project, { file = "edited", taskId = "" } = {}) {
    if (!["edited", "original"].includes(file)) throw new HttpError(400, "请选择从哪张图接着改");
    if (typeof taskId !== "string") throw new HttpError(400, "请求格式无效");
    const own = tasks.filter(task => task.projectId === project.id && (!taskId || task.id === taskId));
    if (taskId && !own.length) throw new HttpError(404, "贴图不存在");
    // Only what exists can be a start: a version still being made has no result to take.
    const sources = own.filter(task => file === "original"
      ? existsSync(taskPath(task, `original.${task.format}`))
      : hasFile(task, "edited") && existsSync(imageFile(task, "edited").file));
    if (!sources.length) throw new HttpError(409, file === "original" ? "这一版没有可用的原始贴图" : "这一版还没有生成结果");
    const version = Math.max(...materialVersions(project).map(item => item.version ?? 1)) + 1;
    const suffix = ` · 第 ${version} 版`;
    const base = project.name.replace(/\s*·\s*第\s*\d+\s*版$/, "");
    const created = newProject({
      name: `${base.slice(0, 60 - suffix.length)}${suffix}`,
      outputMode: "pbr",
      version, material: project.material ?? project.id,
      parent: { projectId: project.id, version: project.version ?? 1, name: project.name, file },
    });
    for (const source of sources) {
      const { file: from, format } = imageFile(source, file);
      const info = await sharp(from).metadata();
      const task = {
        id: randomUUID(), projectId: created.id,
        // The texture keeps its name, marked as the version it starts: name_v2.png.
        name: file === "original" ? source.name : `${safeName(source.name).replace(/_v\d+$/, "")}_v${version}.${format}`,
        sourceUrl: source.sourceUrl, sourceLicense: source.sourceLicense ?? null,
        licenseConfirmation: source.licenseConfirmation ?? null,
        format, width: info.width, height: info.height,
        status: "draft", createdAt: Date.now(), mode: demo ? "demo" : "live",
        model: providers.model, prompt: "", error: null, hasEdited: false, promptId: null,
        derivedFrom: { taskId: source.id, file },
      };
      mkdirSync(join(dataDir, task.id));
      copyFileSync(from, taskPath(task, `original.${format}`));
      tasks.push(task);
    }
    save();
    return created;
  }

  // A finished texture's files can be replaced one by one from the workbench: a map is taken out, fixed elsewhere
  // and sent back. What the run produced stays on disk as it was; the replacement is kept beside it as
  // <name>.custom.png, and the views and the ZIP take the replacement while it exists.
  // Whether a name has a file to take or replace, on the same terms the workbench shows its thumbnail.
  function hasFile(task, name) {
    return name === "edited" ? Boolean(task.hasEdited)
      : task.status === "completed" && task.outputMode !== "edit-only" && existsSync(taskPath(task, `${name}.png`));
  }
  function imageFile(task, name) {
    const custom = task.custom?.[name];
    const format = name === "original" ? task.format : "png";
    return { file: taskPath(task, custom ? custom.file : `${name}.${format}`), format: custom ? "png" : format };
  }
  // What the workbench shows of a file: the file itself up to 4K, and above that a 2K copy made once and kept
  // beside it. A dozen 8K maps at full size would be more than a browser page can hold; a download always has
  // the file itself.
  const views = new Map();
  async function viewFile(task, name) {
    const { file, format } = imageFile(task, name);
    const key = `${file}|${statSync(file).mtimeMs}`;
    if (!views.has(key)) {
      const making = (async () => {
        const info = await pictureInfo(file);
        if (!info || Math.max(info.width, info.height) <= 4096) return { file, format };
        const alpha = Boolean(info.hasAlpha);
        const copy = `${file}.view.${alpha ? "png" : "jpg"}`;
        if (!existsSync(copy)) {
          const picture = sharp(file, { limitInputPixels: maxPixels }).resize({ width: 2048, height: 2048, fit: "inside" });
          writeFileSync(copy, await (alpha ? picture.png() : picture.jpeg({ quality: 90, chromaSubsampling: "4:4:4" })).toBuffer());
        }
        return { file: copy, format: alpha ? "png" : "jpeg" };
      })();
      views.set(key, making);
      making.catch(() => views.delete(key));
    }
    return views.get(key);
  }
  // The replacement carries its moment in the URL, so a browser that cached the generated file asks again.
  function imageUrl(task, name, custom = task.custom?.[name]) {
    return `/batch-api/tasks/${task.id}/image/${name}${custom ? `?v=${custom.at}` : ""}`;
  }
  // A replacement is stored as PNG whatever it arrived as, so the ZIP keeps its file names. A PNG is kept byte
  // for byte: converting it would cut a 16-bit height map down to 8 bits.
  async function replaceFile(res, task, name, image, filename) {
    const info = await pictureInfo(image);
    if (!info || !Object.hasOwn(types, info.format) || (info.pages ?? 1) > 1) {
      throw new HttpError(415, "请选择有效的 PNG、JPG 或 WebP 静态图片");
    }
    if (!info.width || !info.height || info.width * info.height > maxPixels) {
      throw new HttpError(413, tooManyPixels);
    }
    const file = `${name}.custom.png`;
    let png;
    try {
      png = info.format === "png" ? image : await sharp(image).png().toBuffer();
      // Read to the last pixel once, so a file that is cut short is refused here instead of shown broken.
      await sharp(png, { limitInputPixels: maxPixels }).resize(1, 1).raw().toBuffer();
    } catch {
      throw new HttpError(415, "这张图片读不出来，请重新导出后再上传");
    }
    writeFileSync(taskPath(task, file), png);
    update(task, { custom: { ...(task.custom ?? {}), [name]: { file, from: safeName(filename), at: Date.now() } } });
    return json(res, 200, publicTask(task));
  }

  // custom is left out of what the client gets, besides the list of names under `replaced`; it still decides
  // the address of each file.
  function publicTask({ promptId, format, sourceMaps, custom, derivedFrom, ...task }) {
    const url = name => imageUrl(task, name, custom?.[name]);
    return {
      ...task,
      // The client only needs to know which maps the package came with, not the files they were kept in.
      sourceMaps: Object.keys(sourceMaps ?? {}),
      originalUrl: url("original"),
      editedUrl: task.hasEdited ? url("edited") : null,
      // 沿用原贴图 offers the maps the package actually had, so a missing one is not advertised.
      maps: task.status === "completed" && task.outputMode !== "edit-only"
        ? Object.fromEntries(mapIds.filter(map => task.outputMode === "pbr" || existsSync(taskPath(task, `${map}.png`)))
          .map(map => [map, url(map)])) : {},
      // The files the user sent back in place of what the run produced.
      replaced: Object.keys(custom ?? {}),
    };
  }

  function publicProject(project) {
    const own = tasks.filter(task => task.projectId === project.id);
    const count = status => own.filter(task => task.status === status).length;
    const completed = count("completed");
    return {
      id: project.id, name: project.name, prompt: project.prompt, outputMode: project.outputMode,
      fields: project.fields ?? null,
      // Versions are numbered in the order they were made; parent says which version this one starts from.
      version: project.version ?? 1, parent: project.parent ?? null,
      // The id of the material's first version, under which all of its versions are listed.
      material: project.material ?? project.id,
      createdAt: project.createdAt, total: own.length, completed, failed: count("failed"),
      drafts: count("draft"),
      // Started once any texture has left the draft state; the instruction is fixed from then on.
      started: own.some(task => task.status !== "draft"),
      active: own.filter(task => runningStates.includes(task.status)).length,
      downloadUrl: completed ? `/batch-api/projects/${project.id}/download` : null,
      covers: own.slice(0, 4).map(task => imageUrl(task, task.hasEdited ? "edited" : "original")),
    };
  }

  async function processTask(task) {
    const editedPath = taskPath(task, "edited.png");
    try {
      if (!task.hasEdited || !existsSync(editedPath)) {
        update(task, {
          status: "editing", hasEdited: false, promptId: null, aligned: false,
          model: providers.model, editor: demo ? "local-demo" : providers.imageEditor,
        });
        const input = readFileSync(taskPath(task, `original.${task.format}`));
        const edited = await (demo ? demoEdit(input, task.prompt) : providers.edit(input, task.prompt));
        writeFileSync(editedPath, edited);
      }
      if (task.outputMode === "reuse-maps" || task.outputMode === "hybrid") {
        // The edit goes back onto the source's pixel grid; refused when the edit stopped following the source.
        if (!task.aligned) {
          const { png, measure } = await alignToSource(taskPath(task, `original.${task.format}`), editedPath);
          writeFileSync(editedPath, png);
          update(task, { aligned: true, alignment: { stretch: measure.stretch, correlation: measure.correlation } });
        }
        for (const [map, file] of Object.entries(task.sourceMaps)) {
          writeFileSync(taskPath(task, `${map}.png`),
            await sharp(taskPath(task, file)).resize(task.width, task.height, { fit: "fill" }).png().toBuffer());
        }
      }
      if (task.outputMode === "reuse-maps") {
        writeFileSync(taskPath(task, "basecolor.png"), readFileSync(editedPath));
        return update(task, { status: "completed", hasEdited: true, error: null });
      }
      if (task.outputMode === "edit-only") {
        return update(task, { status: "completed", hasEdited: true, error: null });
      }
      update(task, { status: "generating", hasEdited: true });
      const maps = task.outputMode === "hybrid" ? hybridMaps : mapIds;
      // 混合 PBR is the one mode that hands Tatami a source above 2K, and the only one whose maps have to match the
      // size of the package's own: it is fed at 2K and its maps are scaled back up. The maps of 整套 PBR come out
      // at the size Tatami made them, like the edit they were read off.
      const rescale = task.outputMode === "hybrid" && Math.max(task.width, task.height) > 2048;
      let input = readFileSync(editedPath);
      if (rescale) input = await sharp(input).resize({ width: 2048, height: 2048, fit: "inside" }).png().toBuffer();
      let generated;
      if (demo) {
        generated = await demoMaps(input);
      } else {
        if (!task.promptId) update(task, { promptId: await providers.submit(input, task.id, maps) });
        generated = await providers.outputs(task.promptId, maps);
      }
      for (const map of maps) {
        writeFileSync(taskPath(task, `${map}.png`),
          rescale ? await sharp(generated[map]).resize(task.width, task.height, { fit: "fill" }).png().toBuffer() : generated[map]);
      }
      update(task, { status: "completed", error: null });
    } catch (error) {
      update(task, {
        status: "failed",
        // When 沿用原贴图 was refused the edit itself is still worth looking at.
        hasEdited: existsSync(editedPath),
        error: error.message || "处理失败",
        promptId: error.terminal ? null : task.promptId,
      });
    }
  }

  // What is queued goes again by itself once a record could not be written (a full disk, a file held by another
  // program), instead of the rest waiting for the next start.
  let resumeTimer = null;
  async function drain() {
    if (running) return;
    running = true;
    try {
      for (let task = tasks.find(item => item.status === "queued"); task; task = tasks.find(item => item.status === "queued")) {
        try {
          await processTask(task);
        } catch (error) {
          // Only a failed write gets here: a texture that fails is recorded, not thrown, and stays failed.
          console.error(`PBRMAX queue: ${error.message}; the rest is picked up again in 5 s`);
          resumeTimer ??= setTimeout(() => { resumeTimer = null; kick(); }, 5000);
          return;
        }
      }
    } finally {
      running = false;
    }
  }

  function kick() {
    void drain().catch(error => console.error("PBRMAX queue:", error.message));
  }

  // Keep completed edit checkpoints when the local server is restarted.
  const interrupted = tasks.filter(task => ["editing", "generating", "queued"].includes(task.status));
  if (interrupted.length) {
    for (const task of interrupted) {
      task.status = "failed";
      task.error = "本地服务已重启，点击重试继续此任务";
    }
    save();
  }
  // Tasks from before projects existed were each started on their own, so each one becomes a project. A texture
  // that had never been started was imported on its own as well, so it gets a project of its own, named after
  // the moment it arrived.
  const orphans = tasks.filter(task => !task.projectId);
  for (const task of orphans) {
    const project = newProject({
      name: defaultName(task.createdAt ?? Date.now()), prompt: task.prompt,
      outputMode: task.status === "draft" ? null : task.outputMode ?? "pbr", createdAt: task.createdAt ?? Date.now(),
    });
    task.projectId = project.id;
  }
  if (orphans.length) save();
  // Versions made before they carried the id of their material get it by following their parents as far as
  // those go; one whose parents are all gone is a material of its own.
  let carried = false;
  for (const project of projects) {
    if (project.material || !project.parent) continue;
    let top = project;
    for (let step = 0; step < projects.length && top.parent; step++) {
      const up = projects.find(item => item.id === top.parent.projectId);
      if (!up) break;
      top = up;
    }
    project.material = top.material ?? top.id;
    carried = true;
  }
  if (carried) save();
  // A project without textures has nothing to show or download; earlier versions could leave such empty ones behind.
  for (const project of projects.filter(item => !tasks.some(task => task.projectId === item.id))) dropProject(project.id);

  // How sharp says how many bits one channel of a pixel holds.
  const bitDepths = { uchar: 8, ushort: 16, float: 32 };

  // What a download says about its material: the workbench's own account of it — what it is, when it was made,
  // what files it holds and how they were made. Where the texture came from is no part of it: no marketplace, no
  // licence, no source file.
  function materialNote(task, project, names, outputMaps, resolution, files) {
    const previous = project?.parent ? project.parent.version : 0;
    return {
      product, format: "pbrmax-material", formatVersion: 1,
      // The material's name, and its project's, as the file and folder names carry them.
      name: names.material, ...(project ? { project: names.project } : {}),
      createdAt: isoTime(project?.createdAt ?? task.createdAt),
      resolution,
      // Every file of the folder by what it is, with the name it has there.
      files,
      // The maps the output mode ships; edited is the picture they were read off.
      maps: outputMaps,
      prompt: task.prompt,
      mode: task.mode,
      outputMode: task.outputMode ?? "pbr",
      // Which version of its material this texture is — 1 for the first — and the version it was made from when
      // it is not the first.
      ...(project ? { version: project.version ?? 1, ...(previous ? { previousVersion: previous } : {}) } : {}),
      imageEditor: task.mode === "demo" ? "local-demo" : task.model,
      ...(task.editor ? { imageProvider: task.editor } : {}),
      mapGenerator: !outputMaps.length ? null
        : task.outputMode === "reuse-maps" ? "source-package"
        : task.outputMode === "hybrid" ? `${task.mode === "demo" ? "local-demo" : "Comfy Tatami"} + source-package`
        : task.mode === "demo" ? "local-demo" : "Comfy Tatami",
      // 混合 PBR is the one mode whose maps come from two places, so it says which came from where.
      ...(task.outputMode === "hybrid" ? {
        generatedMaps: hybridMaps, reusedMaps: outputMaps.filter(map => !hybridMaps.includes(map)),
      } : {}),
      ...(task.alignment ? { editAlignment: {
        verticalStretch: Number(task.alignment.stretch.toFixed(5)),
        structureCorrelation: Number(task.alignment.correlation.toFixed(3)) } } : {}),
      // The files the user sent back in place of what the run produced: edited and/or maps.
      ...(Object.keys(task.custom ?? {}).length ? { replacedFiles: Object.keys(task.custom) } : {}),
    };
  }

  // What the folder of one finished texture holds in a download: its files under their full names, and
  // material.json beside them. `taken` keeps the folders of one ZIP apart. Returns what the texture is called.
  async function textureFolder(zip, task, project, taken) {
    // 沿用原贴图 and 混合 PBR ship what the package came with, including maps outside the five the workbench previews.
    const fromPackage = task.outputMode === "reuse-maps" || task.outputMode === "hybrid";
    const keptMaps = [...new Set([...mapIds, ...Object.keys(task.sourceMaps ?? {})])]
      .filter(map => existsSync(taskPath(task, `${map}.png`)));
    const outputMaps = task.outputMode === "edit-only" ? [] : fromPackage ? keptMaps : mapIds;
    const ids = ["edited", ...outputMaps];
    // Size and depth are read from the files themselves, so that the names and the note tell what is really there.
    // A file that is gone is refused here, before the ZIP starts going out under a 200.
    const pictures = {};
    for (const id of ids) {
      const { file } = imageFile(task, id);
      if (!existsSync(file)) throw new HttpError(409, "有结果文件已不在数据目录里，无法打包");
      pictures[id] = await sharp(file).metadata().catch(() => null);
    }
    const size = pictures.edited ?? Object.values(pictures).find(Boolean);
    const width = size?.width ?? task.width, height = size?.height ?? task.height;
    const names = exportNames(task, project, width, height);
    const folder = zip.folder(uniqueName(names.base, taken));
    const files = {};
    for (const id of ids) {
      const info = pictures[id];
      files[id] = {
        file: `${names.zip}_${mapName(id)}.png`,
        // The colour pictures are saved as they are seen; the data maps hold their values as they are.
        colorSpace: ["edited", "basecolor"].includes(id) ? "sRGB" : "linear",
        ...(info ? { width: info.width, height: info.height, bitDepth: bitDepths[info.depth] ?? null } : {}),
      };
      folder.file(files[id].file, createReadStream(imageFile(task, id).file));
    }
    const resolution = { width, height, label: resolutionLabel(width, height) };
    folder.file("material.json", JSON.stringify(materialNote(task, project, names, outputMaps, resolution, files), null, 2));
    return names;
  }

  // The name of a download: an ASCII one first for clients that ignore the encoded form, then the name as it is.
  function attachment(name) {
    const ascii = name.replace(/[^\x20-\x7e]+/g, "").replace(/_+/g, "_");
    return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
  }

  // The ZIP goes out as it is read, file by file; `entry` names the download without its .zip.
  function sendZip(res, zip, entry) {
    res.writeHead(200, { "Content-Type": "application/zip", "Content-Disposition": attachment(`${entry}.zip`) });
    const stream = zip.generateNodeStream({ streamFiles: true });
    stream.on("error", error => res.destroy(error));
    res.on("close", () => stream.destroy());
    stream.pipe(res);
  }

  // Finished textures in one ZIP, a folder of its own for each. One texture is downloaded under its own name;
  // several under `prefix`.
  async function download(res, jobs, prefix = `${product}_Materials_${timeToken(Date.now())}`) {
    if (!jobs.length) throw new HttpError(409, "没有可打包的已完成贴图");
    const zip = new JSZip();
    const taken = new Set();
    let names = null;
    for (const task of jobs) {
      names = await textureFolder(zip, task, projects.find(item => item.id === task.projectId), taken);
    }
    sendZip(res, zip, jobs.length === 1 ? names.zip : prefix);
  }

  // Chosen projects in one ZIP, in the order they were chosen: a folder of each project's own, holding what the
  // project's own download holds. A project without a finished texture has nothing to give and is left out.
  async function downloadProjects(res, chosen) {
    const ready = chosen.filter(item => tasks.some(task => task.projectId === item.id && task.status === "completed"));
    if (!ready.length) throw new HttpError(409, chosen.length ? "所选的项目还没有生成结果" : "项目不存在");
    const zip = new JSZip();
    const taken = new Set();
    for (const project of ready) {
      const folder = zip.folder(uniqueName(projectToken(project), taken));
      const inside = new Set();
      for (const task of tasks.filter(item => item.projectId === project.id && item.status === "completed")) {
        await textureFolder(folder, task, project, inside);
      }
    }
    sendZip(res, zip, `${product}_Projects_${ready.length}_${timeToken(Date.now())}`);
  }

  return async function batchApi(req, res, next) {
    const pathname = new URL(req.url, "http://localhost").pathname;
    if (!pathname.startsWith("/batch-api/")) return next();

    try {
      const method = req.method;
      if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && req.headers["sec-fetch-site"] === "cross-site") {
        throw new HttpError(403, "请从本地工作台提交任务");
      }
      if (method === "GET" && pathname === "/batch-api/status") {
        probeComfy();
        return json(res, 200, {
          mode: demo ? "demo" : "live",
          model: providers.model,
          imageEditor: providers.imageEditor,
          imageConfigError: demo ? null : providers.imageConfigError,
          // What .env says about the image API, for the brief that tells an agent how to fill it in; never the key.
          imageSetup: demo ? null : providers.imageSetup,
          // Set when the record of tasks and projects could not be read at start.
          dataError,
          // What 整套 PBR still needs; demo mode generates maps locally.
          comfy: demo ? null : {
            url: providers.comfyUrl, ...providers.requirements,
            ...(comfyProbe.result ?? { state: "checking", message: null, missingNodes: [], missingModels: [] }),
          },
        });
      }
      if (method === "GET" && pathname === "/batch-api/tasks") {
        return json(res, 200, tasks.map(publicTask));
      }
      if (method === "GET" && pathname === "/batch-api/projects") {
        // Newest first. Imported projects are filed in that order already; migrated ones are sorted here.
        return json(res, 200, projects.toSorted((a, b) => b.createdAt - a.createdAt).map(publicProject));
      }
      // The projects picked on 项目 in one download. Ids that are not ids are passed over; ones that match no
      // project simply give no folder.
      if (method === "GET" && pathname === "/batch-api/projects/download") {
        const ids = [...new Set((new URL(req.url, "http://localhost").searchParams.get("ids") ?? "").split(",")
          .filter(id => projectIdPattern.test(id)))];
        if (!ids.length) throw new HttpError(400, "没有选择要下载的项目");
        if (ids.length > maxBatchProjects) throw new HttpError(413, `一次最多下载 ${maxBatchProjects} 个项目`);
        return await downloadProjects(res, ids.map(id => projects.find(item => item.id === id)).filter(Boolean));
      }
      const projectRoute = /^\/batch-api\/projects\/([\da-f-]{36})\/download$/.exec(pathname);
      if (projectRoute) {
        const project = projects.find(item => item.id === projectRoute[1]);
        if (!project) throw new HttpError(404, "项目不存在");
        if (method !== "GET") throw new HttpError(404, "请求不存在");
        // A project of one finished texture is downloaded under that texture's name, as `download` decides.
        return await download(res, tasks.filter(task => task.projectId === project.id && task.status === "completed"), projectToken(project));
      }
      // The next version of a material starts from what this one made: its edited picture by default, or the
      // source picture to make the first version again with another instruction.
      const deriveRoute = /^\/batch-api\/projects\/([\da-f-]{36})\/derive$/.exec(pathname);
      if (deriveRoute) {
        const project = projects.find(item => item.id === deriveRoute[1]);
        if (!project) throw new HttpError(404, "项目不存在");
        if (method !== "POST") throw new HttpError(404, "请求不存在");
        if (req.headers["content-type"] !== "application/json") throw new HttpError(415, "请求格式无效");
        let payload;
        try { payload = JSON.parse(await readBody(req, 4 * 1024)) || {}; } catch { throw new HttpError(400, "请求格式无效");
        }
        const created = await deriveVersion(project, payload);
        return json(res, 201, { projectId: created.id, tasks: tasks.filter(task => task.projectId === created.id).map(publicTask) });
      }
      const editId = projectIdPattern.test(pathname.split("/").at(-1) ?? "") ? pathname.split("/").at(-1) : "";
      if (pathname === `/batch-api/projects/${editId}` && ["PATCH", "DELETE"].includes(method)) {
        const project = projects.find(item => item.id === editId);
        if (!project) throw new HttpError(404, "项目不存在");
        const own = tasks.filter(task => task.projectId === project.id);
        if (method === "PATCH") {
          if (req.headers["content-type"] !== "application/json") throw new HttpError(415, "请求格式无效");
          let payload;
          try { payload = JSON.parse(await readBody(req, 16 * 1024)); } catch { throw new HttpError(400, "请求格式无效"); }
          const next = {};
          if (payload?.name !== undefined) {
            if (typeof payload.name !== "string" || !payload.name.trim()) throw new HttpError(400, "项目名称不能为空");
            if (payload.name.trim().length > 60) throw new HttpError(400, "项目名称最多 60 个字");
            next.name = payload.name.trim();
          }
          if (payload?.prompt !== undefined || payload?.outputMode !== undefined || payload?.fields !== undefined) {
            if (own.some(task => task.status !== "draft")) throw new HttpError(409, "项目已经开始处理，指令不能再修改");
            if (payload.prompt !== undefined) {
              if (typeof payload.prompt !== "string" || payload.prompt.length > 2000) throw new HttpError(400, "修改指令最多 2000 字");
              next.prompt = payload.prompt;
            }
            if (payload.outputMode !== undefined) {
              if (!["edit-only", "pbr", "reuse-maps", "hybrid"].includes(payload.outputMode)) throw new HttpError(400, "请选择有效的输出方式");
              next.outputMode = payload.outputMode;
            }
            if (payload.fields !== undefined) next.fields = briefFields(payload.fields);
          }
          if (!Object.keys(next).length) throw new HttpError(400, "没有要修改的内容");
          Object.assign(project, next);
          save();
          return json(res, 200, publicProject(project));
        }
        // Running work has no cancel yet; deleting under it would leave the queue pointing at nothing.
        if (own.some(task => runningStates.includes(task.status))) throw new HttpError(409, "项目正在处理，完成后再删除");
        trash(project, own);
        for (let index = tasks.length - 1; index >= 0; index--) if (tasks[index].projectId === project.id) tasks.splice(index, 1);
        projects.splice(projects.indexOf(project), 1);
        save();
        return json(res, 200, { ok: true });
      }
      if (method === "POST" && ["/batch-api/tasks", "/batch-api/import-zip"].includes(pathname)) {
        const name = filenameHeader(req, "x-pbr-filename");
        if (!validFilename(name)) throw new HttpError(400, "文件名无效");
        const license = filenameHeader(req, "x-pbr-license");
        if (license && !sourceLicenses.includes(license)) throw new HttpError(400, "素材许可选项无效");
        // Every import founds a project of its own, unless the request names one that has not been started:
        // files picked in one go are one project.
        const requested = String(req.headers["x-pbr-project"] ?? "");
        let project;
        if (requested) {
          project = projectIdPattern.test(requested) ? projects.find(item => item.id === requested) : undefined;
          if (!project) throw new HttpError(404, "项目不存在");
          if (tasks.some(task => task.projectId === project.id && task.status !== "draft")) {
            throw new HttpError(409, "项目已经开始处理，不能再加入贴图");
          }
        } else project = newProject();
        const fields = {
          name,
          projectId: project.id,
          sourceUrl: sourceUrl(filenameHeader(req, "x-pbr-source")),
          sourceLicense: license || null,
        };
        if (pathname === "/batch-api/import-zip") {
          let result;
          // The package is written to the inbox as it arrives and read from there; nothing of it stays after.
          const upload = join(inbox, `${randomUUID()}.zip`);
          mkdirSync(inbox, { recursive: true });
          try {
            await storeBody(req, upload, maxZipBytes);
            result = await importZip(upload, fields);
          } catch (error) {
            if (!requested) dropProject(project.id);
            throw error;
          } finally {
            rmSync(upload, { force: true });
          }
          if (!result.tasks.length) dropProject(project.id);
          return json(res, result.tasks.length ? 201 : 200, { ...result, projectId: project.id });
        }
        try {
          return json(res, 201, await importImage(await readBody(req, maxImageBytes), fields));
        } catch (error) {
          if (!requested) dropProject(project.id);
          throw error;
        }
      }
      if (method === "POST" && pathname === "/batch-api/start") {
        if (req.headers["content-type"] !== "application/json") throw new HttpError(415, "请求格式无效");
        const body = await readBody(req, 128 * 1024);
        let payload;
        try { payload = JSON.parse(body); } catch { throw new HttpError(400, "请求格式无效"); }
        const prompt = typeof payload?.prompt === "string" ? payload.prompt.trim() : "";
        const outputMode = payload?.outputMode ?? "pbr";
        if (!prompt || prompt.length > 2000) throw new HttpError(400, "请输入 1–2000 字的修改指令");
        if (!Array.isArray(payload.ids) || !payload.ids.length) throw new HttpError(400, "请先导入贴图");
        if (!["edit-only", "pbr", "reuse-maps", "hybrid"].includes(outputMode)) throw new HttpError(400, "请选择有效的输出方式");
        const ids = new Set(payload.ids);
        const picked = tasks.filter(task => ids.has(task.id) && task.status === "draft");
        if (!picked.length) throw new HttpError(409, "没有待启动的任务");
        // A project runs once, as a whole: the textures must come from one project that has not been started.
        const projectId = picked[0].projectId;
        if (picked.some(task => task.projectId !== projectId)) throw new HttpError(400, "一次只能启动同一个项目里的贴图");
        const project = projects.find(item => item.id === projectId);
        if (!project) throw new HttpError(409, "项目不存在");
        if (tasks.some(task => task.projectId === projectId && task.status !== "draft")) {
          throw new HttpError(409, "这个项目已经处理过");
        }
        const chosen = tasks.filter(task => task.projectId === projectId && task.status === "draft");
        // 沿用原贴图 needs no ComfyUI; 混合 PBR still runs Tatami for two channels. Every live run has the picture
        // edited first, so the image provider is asked for each time.
        const needsPackage = outputMode === "reuse-maps" || outputMode === "hybrid";
        if (!demo) await providers.check({ includeMaps: outputMode !== "edit-only" && outputMode !== "reuse-maps" })
          .catch(error => { throw new HttpError(503, error.message); });
        if (needsPackage && chosen.some(task => !Object.keys(task.sourceMaps ?? {}).length)) {
          throw new HttpError(400, `${outputMode === "hybrid" ? "混合 PBR " : "沿用原贴图"}需要素材包里的其他贴图通道。请导入带完整贴图的 ZIP，或改选其他输出方式。`);
        }
        Object.assign(project, { prompt, outputMode, startedAt: Date.now() });
        for (const task of chosen) Object.assign(task, { status: "queued", prompt, outputMode, error: null });
        // The run does not wait on the record being written: the queue writes it again as each texture moves on.
        try { save(); } catch (error) { console.error(`PBRMAX: tasks.json could not be written (${error.message}); it is written with the next change`); }
        json(res, 202, { count: chosen.length, projectId: project.id });
        return kick();
      }
      if (method === "GET" && pathname === "/batch-api/download") {
        return await download(res, tasks.filter(task => task.status === "completed"));
      }
      // Only a draft that was never started can be removed; anything that ran belongs to a project.
      const removeRoute = method === "DELETE" && /^\/batch-api\/tasks\/[\da-f-]{36}$/.test(pathname);
      if (removeRoute) {
        const index = tasks.findIndex(task => task.id === pathname.split("/").at(-1));
        if (index < 0) throw new HttpError(404, "任务不存在");
        if (tasks[index].status !== "draft") throw new HttpError(409, "只能移除未开始的任务");
        const [task] = tasks.splice(index, 1);
        trash(projects.find(item => item.id === task.projectId), [task]);
        save();
        dropProject(task.projectId);
        return json(res, 200, { ok: true });
      }

      const route = /^\/batch-api\/tasks\/([\da-f-]{36})\/(retry|download|image\/(?:original|edited|basecolor|normal|height|roughness|ao)|file\/(?:edited|basecolor|normal|height|roughness|ao))$/.exec(pathname);
      const task = route && tasks.find(item => item.id === route[1]);
      if (!task) throw new HttpError(404, "任务不存在");

      if (method === "POST" && route[2] === "retry") {
        if (task.status !== "failed") throw new HttpError(409, "此任务当前无法重试");
        // A run that was refused because the edit changed the picture's structure comes back as 整套 PBR from here,
        // without importing the package again. Nothing else about a run can change once it has started.
        const next = { status: "queued", error: null };
        if (req.headers["content-type"] === "application/json") {
          let payload;
          try { payload = JSON.parse(await readBody(req, 1024)) || {}; } catch { throw new HttpError(400, "请求格式无效"); }
          if (payload.outputMode !== undefined) {
            if (!["reuse-maps", "hybrid"].includes(task.outputMode) || payload.outputMode !== "pbr") {
              throw new HttpError(400, "失败后只能改用「整套 PBR」重试");
            }
            // A new set of maps is a new ComfyUI job, and the edit is no longer measured against the source.
            Object.assign(next, { outputMode: "pbr", promptId: null, aligned: false, alignment: null });
          }
        }
        const mode = next.outputMode ?? task.outputMode;
        if (!demo) await providers.check({ includeMaps: mode !== "edit-only" && mode !== "reuse-maps" })
          .catch(error => { throw new HttpError(503, error.message); });
        if (next.outputMode) {
          // The project says which way it ran; it follows while no texture of it finished any other way.
          const project = projects.find(item => item.id === task.projectId);
          if (project && !tasks.some(item => item !== task && item.projectId === project.id && item.outputMode !== "pbr")) project.outputMode = "pbr";
        }
        update(task, next);
        json(res, 202, publicTask(task));
        return kick();
      }
      if (method === "GET" && route[2] === "download") {
        return await download(res, task.status === "completed" ? [task] : []);
      }
      // One file of a finished texture: taken out on its own, replaced by one the user fixed elsewhere, or put
      // back to what the run produced.
      if (route[2].startsWith("file/")) {
        const name = route[2].slice(5);
        if (!hasFile(task, name)) throw new HttpError(404, "这张贴图还没有生成");
        if (method === "GET") {
          const { file, format } = imageFile(task, name);
          if (!existsSync(file)) throw new HttpError(404, "文件不存在");
          // It goes out under the name it has in the material's download, which is sized after the edited picture.
          const size = await sharp(imageFile(task, "edited").file).metadata().catch(() => null);
          const names = exportNames(task, projects.find(item => item.id === task.projectId), size?.width ?? task.width, size?.height ?? task.height);
          const fileName = `${names.zip}_${mapName(name)}.${format}`;
          res.writeHead(200, {
            "Content-Type": types[format], "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store",
            "Content-Disposition": attachment(fileName),
          });
          const stream = createReadStream(file);
          stream.on("error", error => res.destroy(error));
          res.on("close", () => stream.destroy());
          return stream.pipe(res);
        }
        // A texture can be changed by hand only once nothing will overwrite it any more.
        if (task.status !== "completed") throw new HttpError(409, "生成完成后才能替换或恢复");
        if (method === "PUT") {
          const sent = String(req.headers["x-pbr-filename"] ?? "");
          let filename = sent;
          try { filename = decodeURIComponent(sent); } catch { /* a name that is not encoded is kept as it came */ }
          return await replaceFile(res, task, name, await readBody(req, maxImageBytes), filename);
        }
        if (method === "DELETE") {
          const custom = task.custom?.[name];
          if (!custom) throw new HttpError(404, "这张贴图没有被替换过");
          if (existsSync(taskPath(task, custom.file))) unlinkSync(taskPath(task, custom.file));
          const rest = { ...(task.custom ?? {}) };
          delete rest[name];
          update(task, { custom: rest });
          return json(res, 200, publicTask(task));
        }
      }
      if (method === "GET" && route[2].startsWith("image/")) {
        const name = route[2].slice(6);
        if (name !== "original" && (name === "edited" ? !task.hasEdited
          : task.status !== "completed" || task.outputMode === "edit-only")) {
          throw new HttpError(404, "贴图还未生成");
        }
        if (!existsSync(imageFile(task, name).file)) throw new HttpError(404, "文件不存在");
        const view = await viewFile(task, name);
        res.writeHead(200, { "Content-Type": types[view.format], "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600" });
        const stream = createReadStream(view.file);
        stream.on("error", error => res.destroy(error));
        res.on("close", () => stream.destroy());
        return stream.pipe(res);
      }
      throw new HttpError(404, "请求不存在");
    } catch (error) {
      if (res.headersSent) return res.destroy();
      if (!error.status) console.error("PBRMAX server:", error.message);
      return json(res, error.status || 500, { error: error.status ? error.message : "本地服务出错" });
    }
  };
}
