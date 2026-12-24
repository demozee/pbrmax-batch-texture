import type { PromptForm } from "./promptForm";

export type TaskStatus = "draft" | "queued" | "editing" | "generating" | "completed" | "failed";
export type MapId = "basecolor" | "normal" | "height" | "roughness" | "ao";
// The files of a finished texture that can be taken out and sent back one by one.
export type TextureFile = "edited" | MapId;
// pbr: Tatami generates every map; reuse-maps: the package's own maps; hybrid: Tatami regenerates basecolor and
// roughness, the package's other maps are kept. edit-only (the edited PNG alone) is no longer offered in the
// workbench since 2026-12-20; the API still knows it for projects that ran with it.
export type OutputMode = "pbr" | "edit-only" | "reuse-maps" | "hybrid";
export type SourceLicense = "" | "CC0-1.0" | "Quixel Content License" | "Other";

interface ImportResult {
  tasks: BatchTask[];
  skipped: number;
  // How many of the skipped auxiliary images were kept as the texture's own maps.
  kept?: number;
  issues: { path: string; error: string }[];
}
export interface BatchTask {
  id: string;
  projectId?: string;
  name: string;
  sourceUrl: string;
  sourceLicense?: string | null;
  // Maps that came with the texture's package, e.g. ["normal", "roughness"]; empty for a bare image.
  sourceMaps?: string[];
  width: number;
  height: number;
  status: TaskStatus;
  outputMode?: OutputMode;
  error: string | null;
  originalUrl: string;
  editedUrl: string | null;
  maps: Partial<Record<MapId, string>>;
  // The files the user sent back in place of what the run produced: "edited" and/or map ids.
  replaced?: string[];
}

// A project exists from the moment its first texture is imported; its instruction is filled in before it runs once.
export interface Project {
  id: string;
  name: string;
  prompt: string;
  outputMode: OutputMode | null;
  createdAt: number;
  total: number;
  completed: number;
  drafts: number;
  // True once any texture has left the draft state; the instruction is fixed from then on.
  started: boolean;
  // Textures queued or being worked on right now.
  active: number;
  failed: number;
  downloadUrl: string | null;
  covers: string[];
  // How the instruction was typed in the form while the project had not run; null for one set whole.
  fields: PromptForm | null;
  // The versions of one material are numbered in the order they were made; parent says which version this one
  // starts from, null for the first.
  version: number;
  parent: { projectId: string; version: number; name: string; file: "edited" | "original" } | null;
  // The id of the material's first version, under which all of its versions are listed. Absent on a record from
  // before versions were grouped this way, where the project's own id stands in for it.
  material?: string;
}

// What 整套 PBR needs from ComfyUI; null in demo mode, where maps are generated locally.
export interface ComfySetup {
  url: string;
  state: "checking" | "ok" | "unreachable" | "incomplete";
  message: string | null;
  missingNodes: string[];
  missingModels: string[];
  nodes: string[];
  models: { loader: string; folder: string; name: string }[];
}

// What .env says about the image API, for the brief that tells an agent how to fill it in: addresses and
// names only, and whether a key is there, never the key itself.
export interface ImageSetup {
  provider: "gemini" | "magpie";
  // Empty when the default address is in use.
  url: string;
  // The address carries credentials, a query or a fragment, so the page does not repeat it.
  urlHidden?: boolean;
  model: string;
  hasKey: boolean;
  // Gemini: a gateway with Bearer auth rather than Google's own endpoint.
  gateway?: boolean;
  // Magpie: not on this machine, so a key is required.
  remote?: boolean;
}

export interface ServiceStatus {
  mode: "demo" | "live";
  model: string;
  imageEditor: string;
  imageConfigError: string | null;
  imageSetup?: ImageSetup | null;
  // Set when the record of tasks and projects could not be read when the server started.
  dataError?: string | null;
  comfy: ComfySetup | null;
}

// The front end can be opened on its own, with no workbench service behind it (the copy on GitHub Pages): such a
// host answers 404 with a page rather than JSON. From then on there is nothing to ask the service for, and every
// call says so instead of failing one by one. The real service answers its errors as JSON, so it never looks absent.
let absent = false;
const absentMessage = "这一步要由你电脑上运行的工作台服务来完成：先按左栏底部的提示把工作台跑起来";
export const serviceAbsent = () => absent;

async function call<T>(path: string, options?: RequestInit): Promise<T> {
  if (absent) throw new Error(absentMessage);
  const response = await fetch(`/batch-api${path}`, options);
  const data = await response.json().catch(() => null);
  if (response.status === 404 && data === null) { absent = true; throw new Error(absentMessage); }
  if (!response.ok || !data) throw new Error(data?.error || `本地服务暂不可用（HTTP ${response.status}）`);
  return data as T;
}

// A file on its way in, sent the way that reports how far it has got: fetch does not. It answers like
// `call`, with the service's own words for what went wrong.
function send<T>(path: string, request: { method: string; headers: Record<string, string>; body: File },
  onProgress?: (fraction: number) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (absent) return reject(new Error(absentMessage));
    const xhr = new XMLHttpRequest();
    xhr.open(request.method, `/batch-api${path}`);
    for (const [name, value] of Object.entries(request.headers)) xhr.setRequestHeader(name, value);
    xhr.responseType = "json";
    xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress?.(event.loaded / event.total); };
    xhr.onerror = () => reject(new Error("上传中断，文件没有传完"));
    xhr.onabort = () => reject(new Error("上传已取消"));
    xhr.onload = () => {
      const data = xhr.response;
      if (xhr.status === 404 && !data) { absent = true; return reject(new Error(absentMessage)); }
      if (xhr.status < 200 || xhr.status >= 300 || !data) {
        return reject(new Error(data?.error || `本地服务暂不可用（HTTP ${xhr.status}）`));
      }
      resolve(data as T);
    };
    xhr.send(request.body);
  });
}

export const batchApi = {
  absent: serviceAbsent,
  list: (signal?: AbortSignal) => call<BatchTask[]>("/tasks", { signal }),
  projects: (signal?: AbortSignal) => call<Project[]>("/projects", { signal }),
  status: (signal?: AbortSignal) => call<ServiceStatus>("/status", { signal }),
  // An upload founds a project; files that belong to the same import name it so they land in the same one.
  async upload(file: File, source: string, license: SourceLicense, projectId = "", onProgress?: (fraction: number) => void): Promise<ImportResult> {
    const request = {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-PBR-Filename": encodeURIComponent(file.name),
        "X-PBR-Source": encodeURIComponent(source),
        "X-PBR-License": encodeURIComponent(license),
        ...(projectId ? { "X-PBR-Project": projectId } : {}),
      },
      body: file,
    };
    if (/\.zip$/i.test(file.name)) {
      const { projectId: found, ...result } = await send<ImportResult & { projectId: string }>("/import-zip", request, onProgress);
      return { ...result, tasks: result.tasks.map(task => ({ ...task, projectId: task.projectId ?? found })) };
    }
    const task = await send<BatchTask>("/tasks", request, onProgress);
    return { tasks: [task], skipped: 0, issues: [] };
  },
  // The name can change at any time; the instruction and output mode only before the project runs.
  updateProject: (id: string, fields: { name?: string; prompt?: string; outputMode?: OutputMode; fields?: PromptForm | null }) => call<Project>(`/projects/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(fields),
  }),
  // Deleted work is parked in the data folder's trash/ rather than erased. Refused while the project is running.
  deleteProject: (id: string) => call<{ ok: true }>(`/projects/${id}`, { method: "DELETE" }),
  start: (ids: string[], prompt: string, outputMode: OutputMode) => call<{ count: number; projectId: string }>("/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids, prompt, outputMode }),
  }),
  // A failed texture goes back into the queue. One that ran with the package's own maps can be sent back as
  // 整套 PBR instead, which is what the refusal of a structure-changing edit asks for.
  retry: (id: string, outputMode?: "pbr") => call<BatchTask>(`/tasks/${id}/retry`, outputMode
    ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ outputMode }) }
    : { method: "POST" }),
  // The next version of a material: what an earlier version made becomes the input of a new project, its edited
  // picture by default, or of one texture of it when taskId is given.
  derive: (projectId: string, options: { file: "edited" | "original"; taskId?: string }) => call<{ projectId: string; tasks: BatchTask[] }>(`/projects/${projectId}/derive`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(options),
  }),
  // One file of a finished texture on its own; the server names the download.
  mapFile: (id: string, name: TextureFile) => `/batch-api/tasks/${id}/file/${name}`,
  // A file fixed elsewhere takes the place of the generated one in every view and in the ZIP. The generated
  // file is kept, so restoreMap brings it back.
  async replaceMap(id: string, name: TextureFile, file: File): Promise<BatchTask> {
    return call<BatchTask>(`/tasks/${id}/file/${name}`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream", "X-PBR-Filename": encodeURIComponent(file.name) },
      body: file,
    });
  },
  restoreMap: (id: string, name: TextureFile) => call<BatchTask>(`/tasks/${id}/file/${name}`, { method: "DELETE" }),
  // The server refuses anything that has already been started.
  remove: (id: string) => call<{ ok: true }>(`/tasks/${id}`, { method: "DELETE" }),
  download: (id?: string) => id ? `/batch-api/tasks/${id}/download` : "/batch-api/download",
  downloadProject: (id: string) => `/batch-api/projects/${id}/download`,
  // Projects picked on 项目 in one ZIP, a folder named after each of them.
  downloadProjects: (ids: string[]) => `/batch-api/projects/download?ids=${ids.join(",")}`,
};

// How many projects the server packs into one download; their ids travel in the address.
export const maxBatchProjects = 300;
