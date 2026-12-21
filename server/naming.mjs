// How the workbench names what it gives out. A material's files follow the way a marketplace names an asset — asset,
// resolution, map — with the product in front and the time of the project in between:
//
//   PBRMAX_[<project>_]<asset>_<time>_<resolution>_<map>.png
//   PBRMAX_T_Brick_Herringbone_Red_20261220-1634_4K_BaseColor.png
//   PBRMAX_调研_锈迹_Metal064_20261220-1810_2K_BaseColor.png
//
// A project carries its name into the file names only when the user gave it one: by default a project is named
// after the time of its import, which the time says already.

export const product = "PBRMAX";

// What a map is called in a file name, the way a material's maps are named on the marketplaces. edited is the
// picture the instruction made, before the maps were read off it.
const mapNames = {
  edited: "Edited", basecolor: "BaseColor", normal: "Normal", height: "Displacement", roughness: "Roughness", ao: "AO",
};

export function mapName(id) {
  return mapNames[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
}

const pad = value => String(value).padStart(2, "0");

// A time as it is written in a name: 20261220-1634, by the clock of this machine.
export function timeToken(at) {
  const date = new Date(at);
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

// The same time as machines exchange it, with the zone it was read in: 2026-12-20T16:34:12+08:00.
export function isoTime(at) {
  const date = new Date(at);
  const offset = -date.getTimezoneOffset();
  const sign = offset < 0 ? "-" : "+";
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  const zone = `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${clock}${zone}`;
}

// 1K, 2K, 4K… for the sides textures come in; the width in pixels for any other, both sides when they differ.
export function resolutionLabel(width, height) {
  const scale = Math.log2(width / 1024);
  const label = width >= 1024 && Number.isInteger(scale) ? `${width / 1024}K` : String(width);
  return width === height ? label : `${width}x${height}`;
}

// A texture's name as it came in, with the file's extension and anything a file name cannot hold taken off.
export function safeName(name) {
  return name.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N}._ -]+/gu, "_")
    .replace(/^[. ]+|[. ]+$/g, "").slice(0, 80) || "texture";
}

// One word of a file name out of a name: spaces and the · that marks a version become underscores, as does
// anything a file name cannot hold.
export function nameToken(text, max = 40) {
  return spaces(String(text).replace(/[^\p{L}\p{N}._-]+/gu, "_")).replace(/^[._-]+|[._-]+$/g, "").slice(0, max) || "material";
}

// A run of spaces and underscores is one underscore, as in the name of a marketplace asset.
const spaces = text => text.replace(/\s+/g, "_").replace(/_+/g, "_");

// Two things of one name in one download: the later one is numbered, the way a second file of one name is when
// it is copied into a folder.
export function uniqueName(name, taken) {
  let candidate = name;
  for (let count = 2; taken.has(candidate); count++) candidate = `${name} (${count})`;
  taken.add(candidate);
  return candidate;
}

// A project's default name is the time of its import; a later version of the material adds its number to it.
const defaultProjectName = /^(\d{2})-(\d{2}) (\d{2}):(\d{2})(?: · 第 (\d+) 版)?$/;
// The ending a marketplace puts on the file of a material's base colour, as in T_Brick_Herringbone_Red_4K_BaseColor,
// T_Brick_Herringbone_Red_4K_D or Metal064_Color: the resolution where there is one, and the base colour's own
// name. The material's name is what comes before it.
const marketEnding = /_(?:(?:\d{1,4}|\d[kK])_(?:base[ _]*colou?r|albedo|diffuse|colou?r|[dh])|base[ _]*colou?r|albedo|diffuse|colou?r)$/i;

// A file the workbench named itself, PBRMAX_T_Brick_Herringbone_Red_20261220-1634_4K_BaseColor: brought back in, it
// is the material's name again once the map, the resolution and the time are off it.
const ownFile = /^(PBRMAX_.+?)_\d{8}-\d{4}(?:_\d+(?:K|x\d+)?)?_[A-Za-z]+$/i;

// The material a texture is, by the name it came in under: without the marketplace's ending, and without what the
// workbench's own names add. The ending the workbench gives a later version (_v2) stays, as it is what tells the
// versions apart.
export function materialName(textureName) {
  const stem = safeName(textureName);
  const own = ownFile.exec(stem);
  if (own) return spaces(own[1].replace(/^PBRMAX_/i, "")).slice(0, 60) || "material";
  const version = stem.match(/_v\d+$/)?.[0] ?? "";
  const body = stem.slice(0, stem.length - version.length);
  // A name that would leave nothing but a resolution ("2K_BaseColor", "2048_D") is kept as it is.
  const named = body.replace(marketEnding, "");
  return spaces((named && !/^(?:\d{1,4}|\d[kK])$/i.test(named) ? named : body) + version).slice(0, 60) || "material";
}

// The time a project goes by: the one in its default name, with the year of its own making; otherwise the time
// it was made.
function clockOf(project, fallback) {
  if (!project) return timeToken(fallback);
  const named = defaultProjectName.exec(project.name);
  return named ? `${new Date(project.createdAt).getFullYear()}${named[1]}${named[2]}-${named[3]}${named[4]}` : timeToken(project.createdAt);
}

// What a project is called in a download of several: its folder, and the name of its ZIP when it holds more
// than one texture.
export function projectToken(project) {
  const named = defaultProjectName.exec(project.name);
  const version = named?.[5] ? `_v${named[5]}` : "";
  const own = named ? "" : nameToken(project.name);
  return [product, own, `${clockOf(project)}${version}`].filter(Boolean).join("_");
}

// Everything a finished texture is called in a download, once the size of its files is known:
//   material  its name, as the file names carry it
//   base      the folder its files sit in, and the start of every one of their names
//   zip       what the texture is downloaded as on its own
// The project's name is part of them only where the user gave it one.
export function exportNames(task, project, width, height) {
  const material = materialName(task.name);
  const own = project && !defaultProjectName.test(project.name) ? nameToken(project.name) : "";
  const base = [product, own, material, clockOf(project, task.createdAt)].filter(Boolean).join("_");
  return { material, project: project?.name ?? "", base, zip: `${base}_${resolutionLabel(width, height)}` };
}
