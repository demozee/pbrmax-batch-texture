import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpRight, Box, Check, CircleAlert, CircleHelp, Copy, Ellipsis, Folders, Grid2X2,
  House, Image as ImageIcon, Layers3, LoaderCircle, Pencil, Play, Plus, RotateCcw, ScanLine, Sparkles, Sun,
  Trash2, Upload, X,
} from "lucide-react";
import { batchApi, maxBatchProjects, type BatchTask, type ComfySetup, type ImageSetup, type MapId, type OutputMode, type Project, type ServiceStatus, type SourceLicense, type TextureFile } from "./batchApi";
import { environments } from "./environments";
import { cases, type Case } from "./cases";
import {
  composePrompt, dirtOptions, finishOptions, layoutOptions, noVars, readForm, styleOptions, wearOptions,
  type Finish, type Layout, type PromptForm, type PromptVars, type Style, type Wear,
} from "./promptForm";
import type { FlatReason, PreviewShape } from "./components/MaterialViewport";
import { Onboarding } from "./components/Onboarding";
import "./batch.css";

const MaterialViewport = lazy(() => import("./components/MaterialViewport"));

const maps: { id: MapId; label: string }[] = [
  { id: "basecolor", label: "底色" },
  { id: "normal", label: "法线" },
  { id: "height", label: "高度" },
  { id: "roughness", label: "粗糙度" },
  { id: "ao", label: "环境遮蔽" },
];

const stages: Record<BatchTask["status"], string> = {
  draft: "待开始", queued: "排队中", editing: "改图中", generating: "生成贴图中", completed: "已完成", failed: "失败",
};

type Sample = {
  id: string; name: string; filename: string; source: string; color: string;
  maps?: Partial<Record<MapId, string>>;
};
const tiles = "/samples/tiles066";
const samples: Sample[] = [
  {
    id: "tiles066", name: "六角陶砖", filename: "Tiles066_Color.jpg",
    source: "https://ambientcg.com/a/Tiles066", color: `${tiles}/Color.jpg`,
    maps: {
      basecolor: `${tiles}/Color.jpg`, normal: `${tiles}/NormalGL.jpg`,
      height: `${tiles}/Displacement.jpg`, roughness: `${tiles}/Roughness.jpg`,
      ao: `${tiles}/AmbientOcclusion.jpg`,
    },
  },
  {
    id: "fabric030", name: "细纹织物", filename: "Fabric030_Color.jpg",
    source: "https://ambientcg.com/a/Fabric030", color: "/samples/Fabric030_Color.jpg",
  },
  {
    id: "wood051", name: "深色木纹", filename: "Wood051_Color.jpg",
    source: "https://ambientcg.com/a/Wood051", color: "/samples/Wood051_Color.jpg",
  },
  {
    id: "roofing012", name: "红陶屋瓦", filename: "RoofingTiles012A_Color.jpg",
    source: "https://ambientcg.com/a/RoofingTiles012A", color: "/samples/RoofingTiles012A_Color.jpg",
  },
  {
    id: "metal064", name: "锈蚀金属", filename: "Metal064_Color.jpg",
    source: "https://ambientcg.com/a/Metal064", color: "/samples/Metal064_Color.jpg",
  },
];

const samplePrompt = "将材质改为哑光中性冷灰色，保留原有纹理比例、接缝位置和表面细节，使四边可以连续平铺。";
// A project holding only these was opened by a click on 示例材质 or a case, not by the user's own files.
const builtInSources = new Set([...samples, ...cases].map(item => item.source));
const emptyMaps: Partial<Record<MapId, string>> = {};
// How a file is named in what the workbench says about it.
const fileLabels: Record<TextureFile, string> = { edited: "改图结果", ...Object.fromEntries(maps.map(map => [map.id, map.label])) as Record<MapId, string> };
// Why the model controls are dimmed, shown over them while the 3D view stands in with its flat image.
const flatReasons = {
  webgl: "这个浏览器打不开 3D 预览，现在显示的是平面图：模型、重复和重置视角都不起作用",
  image: "这张贴图没能加载出来，现在显示的是平面图：模型、重复和重置视角都不起作用",
};
type Surface = "auto" | "original" | "edited" | MapId;
type ViewMode = "material" | "single" | "tiled";
type ImageView = { id: Exclude<Surface, "auto">; label: string; url?: string | null };
type Page = "home" | "create" | "projects";
// A version on its way to 输入贴图, to be what the next one starts from.
type VersionDrag = { projectId: string; taskId?: string; file: "edited" | "original"; label: string };

function active(task: BatchTask) {
  return ["queued", "editing", "generating"].includes(task.status);
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "请求失败";
}

function timeLabel(time: number) {
  const pad = (value: number) => String(value).padStart(2, "0");
  const date = new Date(time);
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const outputLabel = (mode: OutputMode | null) => mode === "edit-only" ? "仅改图" : mode === "reuse-maps" ? "沿用原贴图"
  : mode === "hybrid" ? "混合 PBR" : "整套 PBR";

// A project is unfinished until it runs once; it then passes through 处理中 to 已完成 or 有失败.
function projectState(project: Project) {
  return !project.started ? "未开始" : project.active ? "处理中" : project.failed ? "有失败" : "已完成";
}

// A note in the inspector's footer. One about a result also stands on the canvas, where the results are.
type Note = { text: string; tone?: "done" | "warn" };

// How a project that has stopped running ended. It is said when the project is opened, so a result that arrived in
// the background is not missed, and when the project finishes while it is open.
function resultNote(project?: Project): Note | "" {
  if (!project?.started || project.active) return "";
  if (!project.completed) return project.failed ? { text: `生成失败：${project.failed} 张贴图没有出结果，可以重试`, tone: "warn" } : "";
  return {
    text: project.failed
      ? `处理结束：${project.completed} 张完成，${project.failed} 张失败，可以重试`
      : `生成完成：${project.completed} 张贴图的结果已就绪`,
    tone: project.failed ? "warn" : "done",
  };
}

// On a project card: the state with its mark, so a finished one is told from the others at a glance.
function projectBadge(project: Project) {
  if (!project.started) return "";
  return project.active ? "active" : project.failed ? "failed" : "done";
}

// The versions of one material, oldest first. They are told apart by the id of the first one, which every version
// keeps, so the material stays one group when a version in the middle is deleted.
function materialVersions(open: Project, all: Project[]) {
  const material = open.material ?? open.id;
  return all.filter(project => (project.material ?? project.id) === material).sort((a, b) => a.createdAt - b.createdAt);
}

function Preview({ url, label, tiled }: { url: string; label: string; tiled: boolean }) {
  const [ratio, setRatio] = useState(1);
  const [unavailable, setUnavailable] = useState(false);
  if (unavailable) return <div className="preview-missing"><CircleAlert size={18} /> 图片加载失败</div>;
  return (
    <div className={`preview-image ${tiled ? "tiled" : ""}`} style={{ aspectRatio: ratio, "--image-ratio": ratio } as CSSProperties}>
      {Array.from({ length: tiled ? 4 : 1 }, (_, index) => (
        <img key={index} src={url} alt={index === 0 ? label : ""}
          onError={() => setUnavailable(true)}
          onLoad={index === 0 ? event => {
            const image = event.currentTarget;
            if (image.naturalHeight) setRatio(image.naturalWidth / image.naturalHeight);
          } : undefined}
          draggable={false}
        />
      ))}
    </div>
  );
}

// One image of the toolbar. The thumbnail picks what is shown; the files of a finished texture can also be taken
// out one by one and sent back after a fix. Those two are in a window that floats over the toolbar while the
// thumbnail is in use (MapToolsWindow, placed by the page since the toolbar clips what leaves it). A replaced one
// says so on the thumbnail itself, where the mark is the way back to what the run produced. The source and the
// edited picture can also be taken onto 输入贴图 as the start of the next version.
type MapTool = { label: string; text: string; title: string; icon: ReactNode; run: () => void };
// What a thumbnail of a finished texture offers beyond picking it.
type FileActions = { replaced: boolean; busy: boolean; onDownload: () => void; onReplace: () => void; onRestore: () => void };
// The window that lists the lights is this wide, so it can be lined up with the button that opens it.
const ENVIRONMENT_MENU_WIDTH = 236;
// How the thumbnail hands its file window over: it opens under the pointer, closes when the pointer or the focus
// leaves, opens to stay from a click, and opens with the keyboard's way in.
type MapToolsHandlers = {
  open: boolean;
  onEnter: (tile: HTMLElement, byFocus: boolean) => void; onLeave: () => void;
  onToggle: (tile: HTMLElement) => void; onKeyOpen: (tile: HTMLElement) => void;
};
function TextureTile({ image, selected, onSelect, replaced, busy, dragLabel, onDragStart, onDragEnd, onDownload, onReplace, onRestore, tools }: {
  image: ImageView; selected: boolean; onSelect: () => void; replaced?: boolean; busy?: boolean;
  dragLabel?: string; onDragStart?: (event: ReactDragEvent<HTMLElement>) => void; onDragEnd?: () => void;
  onDownload?: () => void; onReplace?: () => void; onRestore?: () => void; tools?: MapToolsHandlers;
}) {
  const files = Boolean(tools && (onDownload || onReplace));
  return (
    <div className={selected ? "batch-map is-selected" : "batch-map"}>
      <button type="button" className="batch-map-pick" disabled={!image.url}
        onClick={event => { if (files && selected) tools.onToggle(event.currentTarget); else onSelect(); }}
        draggable={Boolean(onDragStart)} onDragStart={onDragStart} onDragEnd={onDragEnd}
        title={dragLabel ? `可以拖到「输入贴图」，以${dragLabel}为起点接着改` : undefined}
        // A touch has no hover to keep the window open with, so only a mouse opens it by coming over.
        onPointerEnter={files ? event => { if (event.pointerType === "mouse") tools.onEnter(event.currentTarget, false); } : undefined}
        onPointerLeave={files ? tools.onLeave : undefined}
        onFocus={files ? event => { if (event.currentTarget.matches(":focus-visible")) tools.onEnter(event.currentTarget, true); } : undefined}
        onBlur={files ? tools.onLeave : undefined}
        onKeyDown={files ? event => { if (event.key === "ArrowUp") { event.preventDefault(); tools.onKeyOpen(event.currentTarget); } } : undefined}
        aria-pressed={selected} aria-label={`预览${image.label}`}
        aria-haspopup={files ? "true" : undefined} aria-expanded={files ? tools.open : undefined}>
        <span className="batch-map-image">
          {image.url ? <img src={image.url} alt="" loading="lazy" /> : <ScanLine size={18} strokeWidth={1.35} />}
        </span>
        <span>{image.label}</span>
      </button>
      {/* Without a hover the window opens from a tap on this; the thumbnail's own tap still only picks it. */}
      {files && <button type="button" className="batch-map-more" aria-label={`${image.label}的下载和上传`} title="下载或上传这一张"
        onClick={event => tools.onToggle(event.currentTarget.parentElement.querySelector(".batch-map-pick") as HTMLElement)}><Ellipsis size={13} /></button>}
      {replaced && onRestore && <button type="button" className="batch-map-mark" disabled={busy} onClick={onRestore}
        aria-label={`恢复生成的${image.label}`} title="已替换成你上传的文件，点这里恢复成生成的结果">
        <RotateCcw size={10} strokeWidth={2.2} />已替换
      </button>}
    </div>
  );
}

// Where a thumbnail is on the page, for putting its file window over its top edge.
type MapToolsAnchor = { id: Surface; tile: HTMLElement; left: number; width: number; top: number };

// The download and upload of one thumbnail, in a window over the toolbar's top edge: named after the file, wide
// enough to read and to hit. It stays while the pointer or the focus is on it; the keyboard moves between its
// buttons and leaves the way it came.
function MapToolsWindow({ title, tools, anchor, busy, focusFirst, onEnter, onLeave, onClose }: {
  title: string; tools: MapTool[]; anchor: MapToolsAnchor; busy: boolean; focusFirst: boolean;
  onEnter: () => void; onLeave: () => void; onClose: (where: "back" | "next") => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(anchor.left + anchor.width / 2);
  useLayoutEffect(() => {
    const width = ref.current?.offsetWidth ?? 0;
    setLeft(Math.max(8, Math.min(anchor.left + (anchor.width - width) / 2, window.innerWidth - width - 8)));
    if (focusFirst) ref.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }, [anchor, focusFirst]);
  return <div ref={ref} className="map-tools" role="toolbar" aria-label={`${title}的文件`}
    style={{ left, bottom: window.innerHeight - anchor.top + 8 }}
    onPointerEnter={onEnter} onPointerLeave={onLeave} onFocus={onEnter} onBlur={onLeave}
    onKeyDown={event => {
      const buttons = [...(ref.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
      const index = buttons.indexOf(document.activeElement as HTMLElement);
      if (event.key === "ArrowLeft" || event.key === "ArrowUp" || event.key === "ArrowRight" || event.key === "ArrowDown") {
        event.preventDefault();
        const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
        buttons[(index + step + buttons.length) % buttons.length]?.focus();
      } else if (event.key === "Tab") {
        // The window is at the end of the document; Tab keeps walking the toolbar from where the thumbnail is.
        if (!event.shiftKey && index === buttons.length - 1) { event.preventDefault(); onClose("next"); }
        else if (event.shiftKey && index === 0) { event.preventDefault(); onClose("back"); }
      }
    }}>
    <span className="map-tools-title">{title}</span>
    <span className="map-tools-buttons">
      {tools.map(tool => <button key={tool.label} type="button" aria-label={tool.label} title={tool.title} disabled={busy}
        onClick={tool.run}>{tool.icon}{tool.text}</button>)}
    </span>
  </div>;
}

// A self-contained brief an AI coding agent can follow to install ComfyUI and the Tatami weights.
function setupPrompt(comfy: ComfySetup) {
  const files = [...comfy.models].sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name));
  const loaders = [...new Set(comfy.models.map(model => model.loader))];
  return [
    "请帮我安装并配置 ComfyUI，让它能运行「Comfy Tatami: Image to Material」贴图生成，供我本机的 PBRMAX 批量贴图工作台通过 HTTP API 调用。",
    "如果不想借助 AI 助手，也可以直接运行工作台项目里的 scripts/install_comfy_tatami.py，它会完成下面的安装、下载和核对。",
    "",
    "一、目标",
    "1. 安装最新版 ComfyUI（https://github.com/comfyanonymous/ComfyUI），能用本机 GPU 运行。",
    "2. 下载 Comfy Tatami 需要的全部权重，文件名和目录必须与第三节完全一致，因为工作流按文件名引用。",
    `3. 启动 ComfyUI，并让它监听 ${comfy.url}。`,
    "4. 按第五节逐项验收，全部通过后再告诉我完成。",
    "",
    "二、权重来源",
    "Hugging Face 仓库 Comfy-Org/Comfy-Tatami（Apache-2.0 许可）。仓库的目录结构与 ComfyUI 的 models 目录一致，整仓下载到 models 目录即可：",
    '  hf download Comfy-Org/Comfy-Tatami --local-dir <ComfyUI 目录>/models --exclude "examples/*"',
    "网络不通时可先设置环境变量 HF_ENDPOINT=https://hf-mirror.com。",
    "同一个仓库在魔搭上也有一份（https://modelscope.cn/models/Comfy-Org/Comfy-Tatami），目录结构相同，国内网络可以从这里下载。",
    "",
    "三、需要的文件（相对 ComfyUI 的 models 目录）",
    ...files.map(model => `  ${model.folder}/${model.name}`),
    "",
    "四、需要的节点",
    "按官方模板，工作流只用到 ComfyUI 本体的节点。ComfyUI 版本要足够新，以下节点都必须存在：",
    `  ${comfy.nodes.join(", ")}`,
    "如果某个节点不存在，先把 ComfyUI 升级到最新版；不要安装来源不明的第三方节点。",
    "",
    "五、验收",
    `1. curl -s ${comfy.url}/object_info 能返回 JSON。`,
    "2. 返回的顶层键包含第四节列出的每一个节点。",
    "3. 下列节点可选的文件列表包含对应的文件名：",
    ...loaders.map(loader => `   - ${loader}：${comfy.models.filter(model => model.loader === loader).map(model => model.name).join("、")}`),
    ...(comfy.state === "incomplete" ? ["4. 工作台刚才检测到：" + comfy.message + "。请优先补齐这些。"] : []),
    "",
    "六、收尾",
    `- 如果 ComfyUI 的地址不是 ${comfy.url}，把工作台项目 .env 里的 COMFY_URL 改成实际地址，例如局域网 GPU 主机 http://192.168.1.10:8188。不要改动 .env 里的其它内容，也不要把其中的密钥输出到任何地方。`,
    "- 工作台处理任务时 ComfyUI 必须处于运行状态。",
    "- 工作台使用的 API 工作流在项目的 server/workflows/tatami-api.json：节点 99 是输入图，输出节点 69 底色、91 法线、82 高度、66 粗糙度、79 环境遮蔽，可用于端到端试跑。",
  ].join("\n");
}

const hiddenAddress = "已设置，但地址里带有账号、参数或片段，这里不显示";

// What the workbench reads from .env right now, one line per item, for the brief that has it filled in.
function imageSetupLines(setup: ImageSetup): string[] {
  const key = `密钥：${setup.hasKey ? "已填" : "未填"}`;
  if (setup.provider === "magpie") {
    return [
      "- 接口：Magpie",
      `- 地址：${setup.urlHidden ? hiddenAddress : setup.url || "默认的 http://127.0.0.1:3425"}`,
      `- 模型：${setup.model || "（未填）"}`,
      `- 位置：${setup.remote ? "另一台机器，必须填密钥" : "本机"}`,
      `- ${key}`,
    ];
  }
  // An address without the gateway protocol is a common slip: the request would go out in Google's own format.
  const address = setup.urlHidden ? hiddenAddress
    : !setup.url ? "未设置，使用默认的 https://generativelanguage.googleapis.com"
    : setup.gateway ? setup.url
    : `${setup.url}（没有设 GEMINI_API_PROTOCOL=generate-content，工作台会按 Google 官方接口的格式请求这个地址）`;
  return [
    `- 接口：${setup.gateway ? "公司网关（generate-content 协议，Bearer 鉴权）" : "Google 官方接口（x-goog-api-key 鉴权）"}`,
    `- 地址：${address}`,
    `- 模型：${setup.model}`,
    `- ${key}`,
  ];
}

// A self-contained brief an AI coding agent can follow to fill in the image API part of the workbench's .env: the
// company gateway or Google's own endpoint for Gemini, or Magpie. Separate from the ComfyUI installation brief.
function imagePrompt(setup: ImageSetup | null | undefined, message: string) {
  const magpie = setup?.provider === "magpie";
  const geminiModel = setup && !magpie ? setup.model : "gemini-nano-banana-3";
  return [
    "请帮我配置「PBRMAX 批量贴图」工作台的图像接口：在工作台项目目录里准备 .env，填上公司给我的 API（或 Google 官方接口、Magpie）的地址和密钥，让工作台能调用图像模型改图。这份指令只负责填写 .env，不安装任何软件。",
    "工作台项目目录里有 package.json、.env.example 和 server 文件夹；如果你当前打开的不是这个目录，先问我项目在哪。",
    "",
    "一、目标",
    "1. 在工作台项目目录里，把 .env.example 复制为 .env；已经有 .env 就在原文件上改，不要覆盖其它项。",
    "2. 按第二节填好图像接口的各项，按第五节验收，全部通过后告诉我完成。",
    "3. 密钥只写进 .env 这一个文件（它已在 .gitignore 里），不要写进任何会提交的文件，也不要在聊天、日志、截图里复述它。",
    "",
    "二、.env 里怎么填",
    `工作台用 PBR_IMAGE_PROVIDER 选择接口，两选一。此刻选的是 ${magpie ? "Magpie，先配 B" : "Gemini，先配 A"}；另一种的项保持原样或删掉都可以。`,
    "",
    "A. 公司网关或 Gemini 兼容接口（PBR_IMAGE_PROVIDER=gemini）",
    "  PBR_MODE=live",
    "  PBR_IMAGE_PROVIDER=gemini",
    "  GEMINI_BASE_URL=<网关根地址>           # 例如 https://gateway.company.com，不带 /v1beta",
    "  GEMINI_API_PROTOCOL=generate-content    # 网关用 Bearer 令牌鉴权时必填",
    `  GEMINI_MODEL=<网关提供的图像模型名>      # 默认 ${geminiModel}，以网关的模型列表为准`,
    "  GEMINI_API_KEY=<公司发给我的密钥>",
    "  工作台会发送 POST {GEMINI_BASE_URL}/v1beta/models/{GEMINI_MODEL}:generateContent，请求头带 Authorization: Bearer <GEMINI_API_KEY>。",
    "  公司给的网关如果不是这种路径和鉴权方式（例如是 OpenAI 兼容接口），先告诉我实际格式，不要猜，也不要改工作台的代码。",
    "  直连 Google 官方接口时：不填 GEMINI_BASE_URL 和 GEMINI_API_PROTOCOL（删掉或注释掉），GEMINI_API_KEY 用 Google AI Studio 的密钥。",
    "",
    "B. Magpie（PBR_IMAGE_PROVIDER=magpie）",
    "  PBR_MODE=live",
    "  PBR_IMAGE_PROVIDER=magpie",
    "  MAGPIE_URL=<Magpie 地址>                # 不填时为 http://127.0.0.1:3425",
    "  MAGPIE_MODEL=<模型列表里的完整模型 ID>    # 列表：GET {MAGPIE_URL}/v1/models?kind=image",
    "  MAGPIE_API_KEY=<密钥>                    # Magpie 不在本机时必填",
    "  MAGPIE_IMAGE_SIZE=2048x2048              # 可选，模型只接受特定尺寸时才改",
    "",
    "三、密钥",
    "- 默认把密钥那一行留空，提醒我自己填；只有我明确把密钥交给你时，才把它写进 .env。",
    "- 无论哪种情况，都不要在回复、日志或提交记录里复述密钥。",
    "",
    "四、工作台此刻读到的配置（由工作台生成，不含密钥）",
    ...(setup ? imageSetupLines(setup) : ["- 读取不到当前配置"]),
    `- 工作台的提示：${message}`,
    "",
    "五、验收",
    "1. .env 里 PBR_MODE=live，所选接口的每一项都已填好。",
    "2. 重启工作台（开发时 pnpm run dev，构建后 pnpm start）：.env 只在启动时读取。",
    "3. curl -s http://127.0.0.1:4174/batch-api/status 返回的 JSON 里 imageConfigError 为 null（端口以 PBR_PORT 为准）。",
    "4. 打开 http://127.0.0.1:4174，生成页左栏底部不再出现「图像接口还没有配置好」，「生成 PBR 贴图」可以点击。",
    "5. 不要为了测试去点生成：每生成一张贴图都会消耗 API 额度，什么时候试跑由我决定。",
    "",
    "六、注意",
    "- 这份指令和 ComfyUI 的安装指令是两件事：这里只填 .env，不安装 ComfyUI，也不下载权重。",
    "- 不要改动 .env 里无关的项，例如 COMFY_URL。",
    "- 工作台只监听本机的 127.0.0.1，密钥由本机的 Node 服务读取，页面拿不到它。",
  ].join("\n");
}

// One case as a conversation of two material spheres: the texture as it came in, the typed instruction as a speech
// bubble turned towards it, and what the instruction made. The whole case is a button that opens a project started
// from its source texture.
function CaseStage({ item, disabled, onPick }: { item: Case; disabled: boolean; onPick: () => void }) {
  return (
    <button type="button" className="case-pick" onClick={onPick} disabled={disabled} aria-label={`用这个案例生成：${item.prompt}`}>
      <span className="case-ball"><img src={item.before} alt={`${item.title} 原图`} width={800} height={800} draggable={false} /></span>
      <span className="case-bubble"><Sparkles size={15} aria-hidden="true" /><span>{item.prompt}</span></span>
      <span className="case-ball"><img src={item.after} alt={`${item.title} 结果`} width={800} height={800} loading="lazy" draggable={false} /></span>
    </button>
  );
}

// The floor of the 3D view, laid under the case on Home: the same grid, line for line. The view draws it in a
// shader (MaterialViewport's floorGrid): lines one pixel wide at any size, a brighter line every fifth, thinning
// out with the distance from the viewer. The same arithmetic is done here per pixel on a 2D canvas, for a camera
// that stands where the view's camera does — 2.335 above the floor, tilted 10.17° down, 31° field of view — but
// looks straight at the case, so the floor is symmetric, and lets the grid run out further, so that it reaches
// from the bottom of the page up to its middle. The canvas is the lower 72% of the page; above that the grid has
// already died out.
const FLOOR = {
  cell: 0.5,                                   // world units between lines, as in the view
  height: 2.335,                               // the camera's height above the floor
  pitch: 10.17 * Math.PI / 180,                // how far the camera is tilted down
  tan: Math.tan(15.5 * Math.PI / 180),         // half the vertical field of view (31°)
  fade: [5.5, 11.5] as const,                  // the grid is whole this close to the viewer and gone this far out
  ink: [209, 214, 224] as const,
};
const FLOOR_SHARE = 0.72;                      // how much of the page's height the canvas takes up

function CaseFloor() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    let frame = 0;
    const draw = () => {
      frame = 0;
      // Lines are one pixel wide in the picture, so the picture is drawn at the screen's own resolution.
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.round(element.clientWidth * ratio), height = Math.round(element.clientHeight * ratio);
      if (!width || !height) return;
      element.width = width; element.height = height;
      const page = Math.round(height / FLOOR_SHARE);
      const image = context.createImageData(width, height);
      const data = image.data;
      const { cell, height: above, pitch, tan, fade, ink } = FLOOR;
      const sin = Math.sin(pitch), cos = Math.cos(pitch);
      const wide = tan * width / page, stepX = 2 * wide / width;
      const across = new Float32Array(width);
      for (let column = 0; column < width; column++) across[column] = -wide + (column + 0.5) * stepX;
      // Where a row of the picture looks: from its height in the camera's picture follows where its ray meets
      // the floor — how far away that is and how far in front of the viewer.
      const look = (row: number) => {
        const y = (1 - (row + 0.5) / page * 2) * tan;
        const down = sin - y * cos;
        if (down <= 1e-6) return null;                 // at or above the horizon
        const reach = above / down;
        return { reach, ahead: reach * (cos + y * sin) };
      };
      // 1 on a line, 0 a pixel away from it: the distance to the nearest line, in cells, over a cell's size in pixels.
      const onLine = (value: number, size: number) => Math.max(0, 1 - Math.abs(value - Math.round(value)) / size);
      for (let row = 0; row < height; row++) {
        const here = look(row + page - height), next = look(row + page - height + 1);
        // Rows above the horizon are empty, and so is everything farther than the fade reaches.
        if (!here || !next || here.ahead > fade[1]) continue;
        // The shader's fwidth: how much the grid coordinates move over one pixel, along the row and down from it.
        const reach = here.reach / cell, stepReach = Math.abs(next.reach - here.reach) / cell;
        const sizeX = reach * stepX, sizeZ = Math.max(Math.abs(next.ahead - here.ahead) / cell, 1e-9);
        const depth = here.ahead / cell, ahead = here.ahead / here.reach;
        for (let column = 0; column < width; column++) {
          const x = across[column], size = sizeX + stepReach * Math.abs(x), side = reach * x;
          const minor = Math.max(onLine(side, size), onLine(depth, sizeZ));
          const major = Math.max(onLine(side / 5, size / 5), onLine(depth / 5, sizeZ / 5));
          const t = Math.min(Math.max((here.reach * Math.hypot(x, ahead) - fade[0]) / (fade[1] - fade[0]), 0), 1);
          const alpha = Math.max(minor * 0.17, major * 0.32) * (1 - t * t * (3 - 2 * t));
          const at = (row * width + column) * 4;
          data[at] = ink[0]; data[at + 1] = ink[1]; data[at + 2] = ink[2];
          data[at + 3] = alpha < 0.002 ? 0 : Math.round(alpha * 255);
        }
      }
      context.putImageData(image, 0, 0);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(draw); };
    schedule();
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    return () => { observer.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, []);
  return <canvas ref={canvas} className="case-floor" aria-hidden="true" />;
}

// What is still missing and a button that hands the fix to an AI coding agent. The brief is also in a details, so
// it can be selected by hand where the clipboard is refused.
function SetupNotice({ title, prompt, copyLabel, areaLabel, children }: {
  title: string; prompt: string; copyLabel: string; areaLabel: string; children?: ReactNode;
}) {
  const [note, setNote] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt);
      setNote("已复制。把这段话粘贴给你用的 AI 编程助手即可。");
    } catch {
      setNote("浏览器没有允许自动复制。请展开「查看指令内容」，全选后手动复制。");
    }
  }
  return (
    <div className="setup-notice" role="status">
      <CircleAlert size={15} />
      <div>
        <strong>{title}</strong>
        {children}
        <button type="button" className="batch-button" onClick={() => void copy()}><Copy size={14} /> {copyLabel}</button>
        <details className="setup-details"><summary>查看指令内容</summary>
          <textarea readOnly value={prompt} aria-label={areaLabel} onFocus={event => event.currentTarget.select()} />
        </details>
        {note && <p className="action-note">{note}</p>}
      </div>
    </div>
  );
}

function ComfyNotice({ comfy }: { comfy: ComfySetup }) {
  if (comfy.state === "ok") return null;
  const title = comfy.state === "checking" ? "正在检测 ComfyUI…"
    : comfy.state === "unreachable" ? "未检测到 ComfyUI，生成贴图通道需要先安装"
    : "ComfyUI 已连接，但贴图生成环境还不完整";
  if (comfy.state === "checking") {
    return <div className="setup-notice checking" role="status"><CircleAlert size={15} /><div><strong>{title}</strong></div></div>;
  }
  return (
    <SetupNotice title={title} prompt={setupPrompt(comfy)} copyLabel="复制安装指令" areaLabel="安装指令">
      <p>{comfy.state === "unreachable"
        ? `整套 PBR 由 ComfyUI 上的 Tatami 生成贴图通道，${comfy.url} 现在没有响应。请先按下面的指令完成安装。`
        : `${comfy.message}。补齐后即可生成整套 PBR。`}</p>
    </SetupNotice>
  );
}

// The image API is not configured, so 生成 PBR 贴图 stays disabled until .env says where to send the edits.
function ImageSetupNotice({ setup, message }: { setup: ImageSetup | null | undefined; message: string }) {
  return (
    <SetupNotice title="图像接口还没有配置好" prompt={imagePrompt(setup, message)} copyLabel="复制配置指令" areaLabel="配置指令">
      <p>{`${message}。可以自己按 README 填写工作台目录里的 .env，也可以把指令交给 AI 编程助手。` +
        "它只负责配置接口，和 ComfyUI 的安装指令是两份不同的指令。"}</p>
    </SetupNotice>
  );
}

// A name is edited in place: Enter or leaving the field saves it, Escape keeps the old one.
function NameField({ value, onSave, onDone }: { value: string; onSave: (name: string) => Promise<void>; onDone: () => void }) {
  const [name, setName] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    const next = name.trim();
    if (!next || next === value) { onDone(); return; }
    setSaving(true);
    setError("");
    try { await onSave(next); onDone(); } catch (error) { setError(errorText(error)); setSaving(false); }
  }
  return (
    <span className="name-field">
      <input className="batch-field" value={name} maxLength={60} autoFocus disabled={saving} aria-label="项目名称"
        onChange={event => setName(event.target.value)} onBlur={() => { if (!saving) void save(); }}
        onKeyDown={event => {
          if (event.key === "Enter") { event.preventDefault(); void save(); }
          if (event.key === "Escape") { event.preventDefault(); onDone(); }
        }} />
      {error && <span className="name-field-error" role="alert">{error}</span>}
    </span>
  );
}

// The open project's name in the inspector heading, with its rename control.
function ProjectName({ project, onRename }: { project: Project; onRename: (name: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  if (editing) return <NameField value={project.name} onSave={onRename} onDone={() => setEditing(false)} />;
  return (
    <h2 className="project-name"><span title={project.name}>{project.name}</span>
      <button type="button" className="icon-action" aria-label="重命名项目" title="重命名" onClick={() => setEditing(true)}><Pencil size={13} /></button>
    </h2>
  );
}

// One line of the versions panel. `drag` is what the row hands over when it is taken onto 输入贴图.
type VersionRow = {
  key: string; project: Project; title: string; note: string; image: string;
  state: string; badge: string; drag: VersionDrag; canContinue: boolean;
};

// The versions of one material, newest first, the way the layers of an image are listed, with the picture they
// were all made from at the bottom. A click shows a version; taking one onto 输入贴图 starts the next from it;
// a right-click offers its ZIP and its removal.
function VersionsPanel({ rows, openId, confirming, menuKey, onClose, onOpen, onDrag, onContinue, onMenu, onCancel, onRemove }: {
  rows: VersionRow[]; openId: string; confirming: string; menuKey: string; onClose: () => void; onOpen: (id: string) => void;
  onDrag: (event: ReactDragEvent<HTMLElement> | null, row: VersionRow | null) => void; onContinue: (row: VersionRow) => void;
  onMenu: (row: VersionRow, x: number, y: number) => void; onCancel: () => void; onRemove: (row: VersionRow) => void;
}) {
  return (
    <aside className="versions-panel" aria-label="版本">
      <div className="versions-head">
        <Layers3 size={14} /><h2>版本</h2><span>{rows.filter(row => row.key !== "origin").length}</span>
        <button type="button" className="icon-action" aria-label="收起版本" title="收起" onClick={onClose}><X size={14} /></button>
      </div>
      <p className="versions-hint">把一版拖到左边的「输入贴图」，就能在它的基础上接着改</p>
      <ul className="version-list">
        {rows.map(row => {
          const origin = row.key === "origin";
          const current = !origin && row.project.id === openId;
          // Removal is asked about in the row itself, the way it is on a project card.
          if (confirming === row.key) return <li key={row.key} className="version-row is-confirming">
            <span className="version-confirm-text">删除{row.title}？</span>
            <span className="version-confirm-actions">
              <button type="button" className="batch-button quiet" autoFocus onClick={onCancel}>取消</button>
              <button type="button" className="batch-button danger" onClick={() => onRemove(row)}><Trash2 size={13} /> 删除</button>
            </span>
          </li>;
          const fromOrigin = row.drag.file === "original";
          // The row its menu is about keeps the look of a hovered one: the menu covers the pointer, which would
          // otherwise leave it unclear which version the menu is for.
          const target = row.key === menuKey;
          return <li key={row.key} className={`${current ? "version-row is-current" : "version-row"}${target ? " is-target" : ""}`} draggable
            onDragStart={event => onDrag(event, row)} onDragEnd={() => onDrag(null, null)}
            onContextMenu={origin ? undefined : event => { event.preventDefault(); onMenu(row, event.clientX, event.clientY); }}>
            <button type="button" className="version-pick" aria-pressed={current} title={current ? undefined : `查看${row.title}`}
              onClick={() => { if (!current) onOpen(row.project.id); }}>
              {row.image && <img src={row.image} alt="" />}
              <span className="version-text"><strong>{row.title}</strong><span className="version-note" title={row.note}>{row.note}</span></span>
            </button>
            <span className={`version-state ${row.badge}`}>
              {row.badge === "active" ? <LoaderCircle size={11} className="spinning" /> : row.badge === "failed" ? <CircleAlert size={11} />
                : row.badge === "done" ? <Check size={11} strokeWidth={2.6} /> : null}{row.state}
            </span>
            <button type="button" className="version-continue" disabled={!row.canContinue}
              title={fromOrigin ? "以原图为起点新建一版，换一条指令" : `以${row.title}的改图结果为起点新建一版`}
              aria-label={fromOrigin ? "从原图新建一版" : `接着${row.title}改`}
              onClick={() => onContinue(row)}><Sparkles size={12} />接着改</button>
          </li>;
        })}
      </ul>
    </aside>
  );
}

// One project of the list. A click opens it. The circle in the cover's corner picks it for a download together
// with others, and so does a click with Ctrl or ⌘ held; there is nothing to download before a texture has finished.
function ProjectCard({ project, picked, pickable, onOpen, onPick, onRename, onDelete }: {
  project: Project; picked: boolean; pickable: boolean; onOpen: () => void; onPick: () => void;
  onRename: (name: string) => Promise<void>; onDelete: () => Promise<void>;
}) {
  const [mode, setMode] = useState<"view" | "rename" | "confirm">("view");
  const [error, setError] = useState("");
  // One to three results sit in a row; four form a 2×2 mosaic.
  const columns = project.covers.length > 3 ? 2 : Math.max(project.covers.length, 1);
  // Running work cannot be deleted; the server refuses it, so the button says so up front.
  const locked = project.active > 0;
  function activate(event: ReactMouseEvent<HTMLButtonElement>) {
    if (pickable && (event.ctrlKey || event.metaKey)) { event.preventDefault(); onPick(); } else onOpen();
  }
  async function remove() {
    setError("");
    try { await onDelete(); } catch (error) { setError(errorText(error)); }
  }
  return (
    <article className={`project-card${picked ? " is-picked" : ""}`}>
      {/* The cover and what lies over it share one box, so each keeps its own corner of the picture. */}
      <div className="project-media">
        <button type="button" className="project-cover" onClick={activate} aria-label={`打开项目：${project.name}`}
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {project.covers.map(url => <img key={url} src={url} alt="" loading="lazy" />)}
        </button>
        <button type="button" className="project-pick" role="checkbox" aria-checked={picked} disabled={!pickable} onClick={onPick}
          aria-label={`${picked ? "取消选择" : "选择"}「${project.name}」`}
          title={pickable ? (picked ? "从要一起下载的里面去掉" : "选进要一起下载的；也可以按住 Ctrl 点这张卡片（Mac 上是 ⌘）") : "还没有生成结果，不能下载"}>
          <Check size={12} strokeWidth={3.2} />
        </button>
        {projectBadge(project) && <span className={`project-badge ${projectBadge(project)}`}>
          {project.active ? <LoaderCircle size={12} className="spinning" /> : project.failed ? <CircleAlert size={12} /> : <Check size={12} strokeWidth={2.6} />}
          {projectState(project)}
        </span>}
        {mode === "view" && <div className="project-actions">
          <button type="button" className="icon-action" aria-label="重命名" title="重命名" onClick={() => setMode("rename")}><Pencil size={13} /></button>
          <button type="button" className="icon-action" aria-label="删除" title={locked ? "处理中，完成后再删除" : "删除"} disabled={locked}
            onClick={() => setMode("confirm")}><Trash2 size={13} /></button>
        </div>}
      </div>
      <div className="project-info">
        {mode === "rename" ? <NameField value={project.name} onSave={onRename} onDone={() => setMode("view")} />
          : mode === "confirm" ? <div className="project-confirm">
            <p>删除「{project.name}」？贴图和结果会移到数据目录的 trash 文件夹。</p>
            <span className="project-confirm-actions">
              <button type="button" className="batch-button quiet" onClick={() => setMode("view")}>取消</button>
              <button type="button" className="batch-button danger" onClick={() => void remove()}><Trash2 size={14} /> 删除</button>
            </span>
            {error && <p className="project-confirm-error" role="alert">{error}</p>}
          </div>
          : <button type="button" className="project-summary" onClick={activate}>
            <strong title={project.name}>{project.name}</strong>
            {/* What was asked, so a project is told from its neighbours; the time only while nothing has been typed. */}
            <span className="project-meta">
              <span>{project.total} 张</span>
              {project.outputMode && project.outputMode !== "pbr" && <><span className="meta-dot" /><span>{outputLabel(project.outputMode)}</span></>}
              {!project.prompt && <><span className="meta-dot" /><span>{timeLabel(project.createdAt)}</span></>}
            </span>
            {project.prompt && <span className="project-prompt">{project.prompt}</span>}
            <span className="project-meta">
              {!projectBadge(project) && <span className="project-state">{projectState(project)}</span>}
              {project.total > 1 && project.started && <span>{project.completed}/{project.total} 已完成</span>}
            </span>
          </button>}
      </div>
    </article>
  );
}

// One texture of the open project as a thumbnail in the toolbar; its state shows as a small badge.
function TextureChip({ task, selected, removable, onSelect, onRemove }: {
  task: BatchTask; selected: boolean; removable: boolean; onSelect: () => void; onRemove: () => void;
}) {
  return (
    <span className="texture-chip">
      <button type="button" className="texture-chip-button" aria-pressed={selected} aria-label={`${task.name} · ${stages[task.status]}`}
        title={task.name} onClick={onSelect}>
        <img src={task.editedUrl || task.originalUrl} alt="" loading="lazy" />
        {task.status === "completed" ? <Check size={10} className="texture-chip-state" />
          : active(task) ? <LoaderCircle size={10} className="texture-chip-state spinning" />
          : task.status === "failed" ? <CircleAlert size={10} className="texture-chip-state failed" /> : null}
      </button>
      {removable && <button type="button" className="texture-chip-remove" aria-label={`移除 ${task.name}`} title="移除这张贴图" onClick={onRemove}>
        <X size={10} strokeWidth={2.4} />
      </button>}
    </span>
  );
}

export default function BatchApp() {
  const [jobs, setJobs] = useState<BatchTask[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [status, setStatus] = useState<ServiceStatus>();
  const [serverError, setServerError] = useState("");
  const [page, setPage] = useState<Page>("home");
  // Cards picked on 项目 for one download together; a card is picked by its circle or by a click with Ctrl or ⌘ held.
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const [openId, setOpenId] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [sample, setSample] = useState<Sample>(samples[0]);
  const [surface, setSurface] = useState<Surface>("auto");
  const [viewMode, setViewMode] = useState<ViewMode>("material");
  const [shape, setShape] = useState<PreviewShape>("cylinder");
  const [repeat, setRepeat] = useState(1);
  const [reset, setReset] = useState(0);
  // The 3D view is showing its flat image in place of the model, and why; null while the model itself is shown.
  const [flatModel, setFlatModel] = useState<FlatReason | null>(null);
  const [hinted, setHinted] = useState(false);
  const [library, setLibrary] = useState(false);
  // The tour of the create page asks to be shown again; the first visit shows it without being asked.
  const [tourRun, setTourRun] = useState(0);
  // The instruction is typed in two parts: the main box and the variables under it. `prompt` is the sentence they make.
  const [objectText, setObjectText] = useState("");
  const [vars, setVars] = useState<PromptVars>(noVars);
  const prompt = composePrompt(objectText, vars);
  const form: PromptForm = { text: objectText, vars };
  const pick = <K extends keyof PromptVars>(key: K, value: PromptVars[K]) => setVars(previous => ({ ...previous, [key]: value }));
  // Two asks the pipeline cannot deliver, recognised in the main box for the note under the variables.
  const metalAsked = /金属|铸铁|不锈钢|铁板|钢板|铝板|铜板|合金/.test(objectText);
  const reflectionAsked = /反射|倒影|映出/.test(objectText);
  const [outputMode, setOutputMode] = useState<OutputMode>("pbr");
  const [busy, setBusy] = useState("");
  const [dragging, setDragging] = useState(false);
  // What is being taken onto 输入贴图 from the versions panel or the toolbar, and what the zone says while it hovers.
  const versionDrag = useRef<VersionDrag | null>(null);
  const [dragLabel, setDragLabel] = useState("");
  // The right-click menu of a version, and the version whose removal is being asked about in its row.
  const [versionMenu, setVersionMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const versionMenuRef = useRef<HTMLDivElement>(null);
  const [confirmVersion, setConfirmVersion] = useState("");
  // The file window of a toolbar thumbnail (MapToolsWindow): which thumbnail and where its top edge is; whether it
  // stays until dismissed, having been clicked or keyed open, instead of until the pointer leaves; and whether the
  // keyboard is on its way into it.
  const [mapTools, setMapTools] = useState<{ anchor: MapToolsAnchor; pinned: boolean; focusFirst: boolean } | null>(null);
  // The window opens a moment after the pointer comes to a thumbnail, so passing over the toolbar opens nothing,
  // and closes a moment after the pointer or the focus leaves it, so it survives the way across to itself.
  const mapToolsTimer = useRef(0);
  // The versions panel shows itself once a version can be continued from, until the user puts it away; that
  // choice is remembered.
  const [versionsChoice, setVersionsChoice] = useState<"" | "open" | "closed">(() => {
    try { const stored = localStorage.getItem("pbr.versions"); return stored === "closed" || stored === "open" ? stored : ""; } catch { return ""; }
  });
  useEffect(() => {
    try {
      if (versionsChoice) localStorage.setItem("pbr.versions", versionsChoice);
      else localStorage.removeItem("pbr.versions");
    } catch { /* then it is remembered for this page only */ }
  }, [versionsChoice]);
  // The light the model is looked at in, and whether the sky of it stands behind the model; both are remembered.
  const [environmentId, setEnvironmentId] = useState(() => {
    try {
      const stored = localStorage.getItem("pbr.environment");
      return environments.some(item => item.id === stored) ? stored as string : "studio";
    } catch { return "studio"; }
  });
  const environment = environments.find(item => item.id === environmentId) ?? environments[0];
  const [environmentBackground, setEnvironmentBackground] = useState(() => {
    try { return localStorage.getItem("pbr.environment.background") !== "off"; } catch { return true; }
  });
  useEffect(() => {
    try {
      if (environmentId === "studio") localStorage.removeItem("pbr.environment");
      else localStorage.setItem("pbr.environment", environmentId);
      if (environmentBackground) localStorage.removeItem("pbr.environment.background");
      else localStorage.setItem("pbr.environment.background", "off");
    } catch { /* then it is remembered for this page only */ }
  }, [environmentId, environmentBackground]);
  // The window over the toolbar that lists the lights (environmentMenu), by the button that opens it.
  const [environmentMenu, setEnvironmentMenu] = useState<{ right: number; top: number; bottom: number } | null>(null);
  const environmentMenuRef = useRef<HTMLDivElement>(null);
  const environmentButton = useRef<HTMLButtonElement>(null);
  function closeEnvironmentMenu() {
    setEnvironmentMenu(null);
    environmentButton.current?.focus();
  }
  // It goes when the page moves under it; Esc closes it from wherever the focus is, before that acts on the key.
  useEffect(() => {
    if (!environmentMenu) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeEnvironmentMenu();
    };
    const close = () => setEnvironmentMenu(null);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKey, true);
    environmentMenuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [environmentMenu]);
  // The light lighting the model right now. A sky that cannot be read is reported once and the choice goes back
  // to it, so the button never names a light the model is not in; the report goes when a sky does load.
  const appliedEnvironment = useRef("studio");
  const environmentReady = useCallback((id: string) => {
    // Going back to the light that was in use is not a change: the report of the one that failed stays to be read.
    if (appliedEnvironment.current === id) return;
    appliedEnvironment.current = id;
    setErrors(list => list.some(text => text.startsWith("环境「")) ? list.filter(text => !text.startsWith("环境「")) : list);
  }, []);
  const reportEnvironment = useCallback((label: string) => {
    setErrors([`环境「${label}」加载不出来，先沿用原来的光照`]);
    setEnvironmentId(appliedEnvironment.current);
  }, []);
  // On a phone the versions panel would cover the model, so it waits to be asked for.
  const [phone, setPhone] = useState(() => window.matchMedia("(max-width: 760px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 760px)");
    const change = () => setPhone(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  // The menu is placed by hand, so it goes when the page moves under it. Its first item takes the focus when it
  // opens, so the keyboard works from there; Esc closes it whatever has the focus, before that acts on the key.
  useEffect(() => {
    if (!versionMenu) return;
    const close = () => setVersionMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKey, true);
    versionMenuRef.current?.querySelector<HTMLElement>("[role=menuitem]:not(:disabled)")?.focus();
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [versionMenu]);
  const [note, setNote] = useState<Note | "">("");
  const setNotice = (text: string) => setNote(text ? { text } : "");
  const [errors, setErrors] = useState<string[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  // The picker for a file that replaces a texture's map, and the map the picked file is for.
  const replaceInput = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<TextureFile | null>(null);
  const inFlight = useRef(false);
  const pollGeneration = useRef(0);
  // Set while 开始 is being sent, so the instruction is not saved to a project that is already running.
  const starting = useRef(false);
  // The open project's id as of the latest render, for use after an await.
  const openIdRef = useRef(openId);
  openIdRef.current = openId;
  // Set once the first load has been looked at, so a project the user closed on purpose is not put back.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !status) return;
    resumed.current = true;
    // Work in progress should survive a reload: the newest project that has not run is back on the canvas
    // when the user comes to 生成. The app still opens on Home.
    const waiting = projects.find(project => !project.started);
    if (waiting) { setOpenId(waiting.id); setSelectedId(jobs.find(task => task.projectId === waiting.id)?.id ?? ""); }
  }, [projects, status, jobs]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const generation = pollGeneration.current;
      try {
        const [tasks, list, state] = await Promise.all([
          batchApi.list(controller.signal), batchApi.projects(controller.signal), batchApi.status(controller.signal),
        ]);
        // An answer that was already on its way when something was started, made or deleted is older than what the
        // page holds now; the next one brings the rest.
        if (generation === pollGeneration.current) { setJobs(tasks); setProjects(list); }
        setStatus(state);
        setServerError("");
      } catch (error) {
        if (!controller.signal.aborted) setServerError(errorText(error));
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 1500);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);

  function record(task: BatchTask) {
    pollGeneration.current++;
    setJobs(previous => previous.some(item => item.id === task.id)
      ? previous.map(item => item.id === task.id ? task : item)
      : [...previous, task]);
  }

  // Every file of a finished texture can be taken out on its own and sent back after a fix; the source cannot.
  // A replacement shows in every view and in the ZIP at once, and the generated file stays for a way back.
  function downloadFile(name: TextureFile) {
    if (!selected) return;
    const link = document.createElement("a");
    link.href = batchApi.mapFile(selected.id, name);
    link.download = "";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  function askReplace(name: TextureFile) {
    replaceTarget.current = name;
    replaceInput.current?.click();
  }

  async function replacePicked(file: File | undefined) {
    const name = replaceTarget.current;
    replaceTarget.current = null;
    if (!file || !name || !selected) return;
    await action("正在替换", async () => {
      record(await batchApi.replaceMap(selected.id, name, file));
      setProjects(await batchApi.projects());
      setNotice(`已替换「${fileLabels[name]}」，预览和下载的 ZIP 都用新的这张`);
    });
  }

  async function restoreFile(name: TextureFile) {
    if (!selected) return;
    await action("正在恢复", async () => {
      record(await batchApi.restoreMap(selected.id, name));
      setProjects(await batchApi.projects());
      setNotice(`「${fileLabels[name]}」已恢复成生成的结果`);
    });
  }

  // `keep` leaves the picked thumbnail as it is, for a texture that is shown in the place of another one.
  function showTask(id: string, keep = false) {
    setSelectedId(id);
    if (!keep) setSurface("auto");
    setLibrary(false);
  }

  // A library sample is looked at on its own, so the open project makes room for it; it stays in 项目.
  function showSample(next: Sample) {
    setSample(next);
    setOpenId("");
    setSelectedId("");
    setSurface("auto");
    setViewMode("material");
    setLibrary(false);
  }

  // The create page is the open project: its textures, its instruction and its results. Another version of the
  // material that is open keeps the preview as it is, the mode and the picked thumbnail alike, so the versions are
  // compared in one view; a thumbnail the new version does not have yet falls back to the default one. Anything
  // else opens on the model. `known` is the list of projects to look the version up in, and `knownJobs` its
  // textures, when they are newer than the ones in state, as right after the version was made.
  function openProject(id: string, known = projects, knownJobs = jobs) {
    const target = known.find(item => item.id === id);
    const keeps = Boolean(open && target) && (target.material ?? target.id) === (open.material ?? open.id);
    setOpenId(id);
    setPage("create");
    if (!keeps) setViewMode("material");
    setNote(resultNote(target));
    showTask(knownJobs.find(task => task.projectId === id)?.id ?? "", keeps);
  }

  // A case opens a project of its own, with its source image, instruction and output mode. It takes the place of a
  // project that an earlier case or 示例材质 opened and the user has not run, so trying cases does not pile them up.
  async function applyCase(item: Case) {
    const previous = open && !open.started && projectTasks.length
      && projectTasks.every(task => task.sourceLicense === "CC0-1.0" && builtInSources.has(task.sourceUrl)) ? open.id : "";
    const created = await importEntries([{ label: item.title, source: item.sourceUrl, license: "CC0-1.0", read: async () => {
      const response = await fetch(item.source);
      if (!response.ok) throw new Error("案例原图无法读取");
      return new File([await response.blob()], item.filename, { type: "image/jpeg" });
    } }], { prompt: item.prompt, outputMode: item.outputMode, fields: null });
    // The new project is already open by now, so the replaced one must not close it on its way out.
    if (created && previous && previous !== created) await deleteProject(previous, false).catch(() => {});
  }

  // The next version of the material: what this version made becomes the input of a project of its own, opened at
  // once with an empty instruction. The earlier version stays as it was.
  async function deriveVersion(drag: VersionDrag) {
    const source = projects.find(project => project.id === drag.projectId);
    if (!source) return;
    await action("正在新建下一版", async () => {
      const made = await batchApi.derive(source.id, { file: drag.file, ...(drag.taskId ? { taskId: drag.taskId } : {}) });
      const list = await batchApi.projects();
      const created = list.find(project => project.id === made.projectId);
      if (!created) throw new Error("新一版没有建成");
      // The new version's textures go straight onto the list, so the canvas opens on the first of them rather than on
      // a library sample until the next poll brings them.
      pollGeneration.current++;
      setProjects(list);
      setJobs(previous => [...previous.filter(task => !made.tasks.some(item => item.id === task.id)), ...made.tasks]);
      openProject(created.id, list, made.tasks);
      setNotice(`已新建第 ${created.version} 版，起点是${drag.label}。写下这次要怎么改`);
    });
  }

  // A version picked up from the panel or the toolbar; nothing when it is let go.
  function startVersionDrag(event: ReactDragEvent<HTMLElement> | null, drag: VersionDrag | null) {
    versionDrag.current = drag;
    if (!event || !drag) { setDragLabel(""); return; }
    // A thumbnail taken onto 输入贴图 takes nothing else with it.
    setMapTools(null);
    event.dataTransfer.setData("application/x-pbr-version", JSON.stringify(drag));
    event.dataTransfer.effectAllowed = "copy";
  }

  async function action(label: string, work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(label);
    setErrors([]);
    setNotice("");
    try {
      await work();
    } catch (error) {
      setErrors([errorText(error)]);
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }

  // One import founds one project: the first file creates it and the rest of the same import name it. The
  // instruction on the form travels with it, so a prompt typed before the file arrived is not lost.
  async function importEntries(entries: { label: string; source: string; license: SourceLicense; read: () => Promise<File> }[],
    settings: { prompt: string; outputMode: OutputMode; fields: PromptForm | null }) {
    if (!entries.length) return "";
    let created = "";
    await action("正在导入", async () => {
      const added: BatchTask[] = [];
      const failures = [];
      let skipped = 0, kept = 0, name = "";
      for (const entry of entries) {
        try {
          const result = await batchApi.upload(await entry.read(), entry.source, entry.license, created);
          created ||= result.tasks[0]?.projectId ?? "";
          added.push(...result.tasks);
          for (const task of result.tasks) record(task);
          skipped += result.skipped;
          kept += result.kept ?? 0;
          failures.push(...result.issues.map(issue => `${entry.label} / ${issue.path}：${issue.error}`));
        } catch (error) {
          failures.push(`${entry.label}：${errorText(error)}`);
        }
      }
      if (created) {
        try {
          const project = await batchApi.updateProject(created, settings);
          name = project.name;
          setProjects(previous => [project, ...previous.filter(item => item.id !== project.id)]);
        } catch (error) {
          failures.push(errorText(error));
        }
        openProject(created);
        showTask(added[0].id);
        setNotice(`已导入 ${added.length} 张贴图，新建项目「${name}」`
          + (skipped ? ` · 跳过 ${skipped} 张辅助图，其中 ${kept} 张保留为原贴图` : ""));
      }
      setErrors(failures);
    });
    return created;
  }

  function importFiles(files: FileList | null) {
    // Source and licence are no longer asked for; the API still accepts them for scripted imports.
    return importEntries(Array.from(files ?? []).map(file => ({
      label: file.name, source: "", license: "", read: async () => file,
    })), { prompt, outputMode, fields: form });
  }

  function importSamples(items: Sample[]) {
    void importEntries(items.map(item => ({
      label: item.name,
      source: item.source,
      license: "CC0-1.0",
      read: async () => {
        const response = await fetch(item.color);
        if (!response.ok) throw new Error("示例文件无法读取");
        return new File([await response.blob()], item.filename, { type: "image/jpeg" });
      },
    })), { prompt, outputMode, fields: form });
    // The library is reached from the inspector link and has no tab of its own, so it closes once the samples are in.
    setLibrary(false);
  }

  const view = page;
  const open = projects.find(project => project.id === openId);
  const projectTasks = open ? jobs.filter(task => task.projectId === open.id) : [];
  const drafts = projectTasks.filter(task => task.status === "draft");
  // 沿用原贴图 and 混合 PBR only make sense for textures that arrived with the rest of their package, and the server
  // takes a project only as a whole: they are shown when every texture still to run has its maps, or for a project
  // that ran with one of them (2026-12-20 按用户要求改，原来一直在，不可用时置灰)。
  const canReuse = drafts.length > 0 && drafts.every(task => Boolean(task.sourceMaps?.length));
  const reuseOffered = canReuse || outputMode === "reuse-maps" || outputMode === "hybrid";
  // They are only offered while a queued texture has maps; fall back to 整套 PBR once none does. A project that has
  // run keeps the mode it ran with, even though it no longer has a queued texture to tell.
  useEffect(() => {
    if (!open?.started && (outputMode === "reuse-maps" || outputMode === "hybrid") && !canReuse) setOutputMode("pbr");
  }, [open?.started, outputMode, canReuse]);
  const running = projectTasks.filter(active).length;
  // Ran once, and nothing is left to wait for.
  const started = Boolean(open?.started);
  const finished = started && !running && !drafts.length;
  // Every failure ran with the package's own maps, so going again as 整套 PBR is a way out for all of them.
  const switchable = finished && open.failed > 0 && projectTasks.filter(task => task.status === "failed")
    .every(task => task.outputMode === "reuse-maps" || task.outputMode === "hybrid");
  // While the open project is watched, the note that said it had started gives way to how it ended.
  const wasRunning = useRef(false);
  useEffect(() => {
    const working = running > 0 || Boolean(open?.active);
    if (open && wasRunning.current && !working) setNote(resultNote(open));
    wasRunning.current = working;
  }, [open?.id, running, open?.active]);
  // A texture that was removed must not leave the canvas empty while its project is open; the one shown in its
  // place keeps the picked thumbnail. The same path selects the texture of a version that was just made, whose
  // tasks were not there yet when it was opened.
  const selectionLost = Boolean(open) && projectTasks.length > 0 && !projectTasks.some(task => task.id === selectedId);
  useEffect(() => { if (selectionLost) showTask(projectTasks[0].id, true); }, [selectionLost, open?.id]);
  // The instruction on the form belongs to the open project: it is loaded when a project is opened…
  useEffect(() => {
    if (!open) return;
    // A project that had chosen 仅改图 before it was removed (2026-12-20) and has not run goes with 整套 PBR.
    const saved = readForm(open.fields, open.prompt);
    setObjectText(saved.text);
    setVars(saved.vars);
  }, [open?.id]);
  // The way a project ran is the server's to say, and it can change under the page: a failure retried as 整套 PBR.
  // A project that had chosen 仅改图 before it was removed (2026-12-20) and has not run goes with 整套 PBR.
  useEffect(() => {
    if (open?.outputMode) setOutputMode(!open.started && open.outputMode === "edit-only" ? "pbr" : open.outputMode);
  }, [open?.id, open?.outputMode]);
  // …and saved as it is typed, so it is still there when the project is reopened. A project that has not chosen
  // an output mode yet counts as agreeing with the form: merely looking at it must not write to it. The sentence
  // is made from the form, so the form alone decides whether anything changed.
  const savedForm = JSON.stringify(readForm(open?.fields, open?.prompt ?? ""));
  useEffect(() => {
    if (!open || open.started) return;
    if ((open.outputMode === null || open.outputMode === outputMode) && savedForm === JSON.stringify(form)) return;
    const save = () => {
      if (starting.current) return;
      batchApi.updateProject(open.id, { prompt, outputMode, fields: form })
        .then(project => setProjects(previous => previous.map(item => item.id === project.id ? project : item)))
        .catch(() => {});
    };
    const timer = setTimeout(save, 500);
    // Leaving for another project before the delay is up takes the edit with it unless it is written out here.
    return () => { clearTimeout(timer); if (openIdRef.current !== open.id) save(); };
  }, [open?.id, open?.started, open?.prompt, open?.outputMode, savedForm, prompt, objectText, vars, outputMode]);
  // The canvas shows a texture of the open project; with no project open it shows the library sample.
  const selected = jobs.find(task => task.id === selectedId && task.projectId === openId);
  const textureMaps = selected ? selected.maps : sample.maps ?? emptyMaps;
  const original = selected?.originalUrl ?? sample.color;
  const edited = selected?.editedUrl;
  const label = selected?.name ?? sample.name;
  const channelImages: ImageView[] = maps.map(map => ({ ...map, url: textureMaps[map.id] }));
  const sources: ImageView[] = selected
    ? [{ id: "original", label: "原始贴图", url: original }, { id: "edited", label: "改图结果", url: edited }]
    : [{ id: "original", label: "原始贴图", url: original }];
  const defaultSurface = textureMaps.basecolor ? "basecolor" : edited ? "edited" : "original";
  const current = [...sources, ...channelImages].find(image => image.id === surface && image.url)
    ?? [...sources, ...channelImages].find(image => image.id === defaultSurface)
    ?? sources[0];
  // What the model wears follows the thumbnail that was picked. 原始贴图 has no maps of its own; 改图结果 and
  // 底色 come with the maps generated from them; a data map is worn on its own, as it is, so its pattern is judged
  // on the model the same way as in the flat view.
  const shown = current.id;
  const soloMap = shown !== "basecolor" ? channelImages.find(image => image.id === shown)?.url : undefined;
  const wornMaps = shown === "original" || soloMap ? emptyMaps : textureMaps;
  const materialColor = shown === "original" ? original
    : shown === "edited" ? edited ?? original
    : soloMap ?? wornMaps.basecolor ?? edited ?? original;
  const showMaps = selected?.outputMode !== "edit-only" && (Boolean(selected) || Boolean(sample.maps));
  // What one thumbnail offers beyond picking it: the files of a finished texture, never the source.
  const doneTask = selected?.status === "completed" ? selected : null;
  function fileActions(id: ImageView["id"]): Partial<FileActions> {
    if (!doneTask || id === "original") return {};
    return {
      replaced: doneTask.replaced?.includes(id), busy: Boolean(busy),
      onDownload: () => downloadFile(id), onReplace: () => askReplace(id), onRestore: () => void restoreFile(id),
    };
  }
  // The file window opens under the pointer, goes when the pointer or the focus leaves, and stays when it was
  // clicked or keyed open. It sits over the top edge of the thumbnail, placed by the page because the toolbar
  // clips what leaves it. Esc puts it away for as long as the same thumbnail keeps the keyboard's focus, so it
  // does not come straight back.
  const mapToolsDismissed = useRef<HTMLElement | null>(null);
  function showMapTools(id: ImageView["id"], tile: HTMLElement, pinned = false, focusFirst = false) {
    window.clearTimeout(mapToolsTimer.current);
    mapToolsDismissed.current = null;
    const rect = tile.getBoundingClientRect();
    setMapTools(previous => previous && previous.anchor.tile === tile && previous.pinned === pinned && previous.focusFirst === focusFirst
      ? previous
      : { anchor: { id, tile, left: rect.left, width: rect.width, top: rect.top }, pinned, focusFirst });
  }
  function enterMapTools(id: ImageView["id"], tile: HTMLElement, byFocus: boolean) {
    if (byFocus && mapToolsDismissed.current === tile) return;
    mapToolsDismissed.current = null;
    window.clearTimeout(mapToolsTimer.current);
    mapToolsTimer.current = window.setTimeout(() => showMapTools(id, tile), 80);
  }
  function stayMapTools() {
    window.clearTimeout(mapToolsTimer.current);
  }
  function leaveMapTools() {
    window.clearTimeout(mapToolsTimer.current);
    mapToolsTimer.current = window.setTimeout(() => setMapTools(previous => previous?.pinned ? previous : null), 160);
  }
  function toggleMapTools(id: ImageView["id"], tile: HTMLElement) {
    if (mapTools?.anchor.tile !== tile) showMapTools(id, tile, true, true);
    else if (mapTools.pinned) closeMapTools("back");
    else showMapTools(id, tile, true, true);
  }
  // The keyboard leaves the window the way it came, or on to the next thumbnail as if the window were not there.
  function closeMapTools(where: "back" | "next" | null) {
    const tile = mapTools?.anchor.tile;
    setMapTools(null);
    window.clearTimeout(mapToolsTimer.current);
    if (!tile?.isConnected || !where) return;
    if (where === "back") { tile.focus(); return; }
    const tiles = [...document.querySelectorAll<HTMLElement>(".batch-map-pick:not(:disabled)")];
    (tiles[tiles.indexOf(tile) + 1] ?? tile).focus();
  }
  // How such a thumbnail hands its window over; a thumbnail without files to take out has no window.
  function mapToolsFor(id: ImageView["id"]): MapToolsHandlers | undefined {
    if (!doneTask || id === "original") return undefined;
    return {
      open: mapTools?.anchor.id === id,
      onEnter: (tile, byFocus) => enterMapTools(id, tile, byFocus), onLeave: leaveMapTools,
      onToggle: tile => toggleMapTools(id, tile), onKeyOpen: tile => showMapTools(id, tile, true, true),
    };
  }
  const mapToolsImage = mapTools ? [...sources, ...channelImages].find(image => image.id === mapTools.anchor.id) : undefined;
  const mapToolsActions = mapToolsImage ? fileActions(mapToolsImage.id) : {};
  const mapToolsList: MapTool[] = !mapToolsImage ? [] : [
    ...(mapToolsActions.onDownload ? [{ label: `下载${mapToolsImage.label}`, text: "下载", title: "只下载这一张", icon: <ArrowDownToLine size={14} />,
      run: () => { mapToolsActions.onDownload?.(); closeMapTools(null); } }] : []),
    ...(mapToolsActions.onReplace ? [{ label: `上传${mapToolsImage.label}`, text: "上传", title: "上传在本地改好的这一张，替换生成的结果；生成的那一张留着，可以恢复", icon: <Upload size={14} />,
      run: () => { mapToolsActions.onReplace?.(); closeMapTools(null); } }] : []),
  ];
  // A window whose thumbnail has lost its files, or has gone with the project that was switched away from, closes.
  useEffect(() => { if (mapTools && !mapToolsList.length) setMapTools(null); }, [mapTools, mapToolsList.length]);
  // One that was opened to stay goes when the pointer presses anywhere else; either kind goes when the page moves
  // under it, and Esc closes it from wherever the focus is, before that acts on the key.
  useEffect(() => {
    if (!mapTools) return;
    const close = () => setMapTools(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      const inside = Boolean(document.activeElement?.closest(".map-tools"));
      mapToolsDismissed.current = mapTools.anchor.tile;
      setMapTools(null);
      if (inside && mapTools.anchor.tile.isConnected) mapTools.anchor.tile.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (mapTools.pinned && !target?.closest(".map-tools") && !target?.closest(".batch-map")) close();
    };
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [mapTools]);
  // 原始贴图 and 改图结果 can be taken onto 输入贴图 as well, to start the next version from that one texture.
  function dragActions(id: ImageView["id"]) {
    if (!open || !selected) return {};
    const take = (file: "edited" | "original", dragLabel: string) => ({
      dragLabel,
      onDragStart: (event: ReactDragEvent<HTMLElement>) => startVersionDrag(event, { projectId: open.id, taskId: selected.id, file, label: dragLabel }),
      onDragEnd: () => startVersionDrag(null, null),
    });
    if (id === "original") return take("original", `第 ${open.version} 版的原图`);
    if (id === "edited" && edited) return take("edited", `第 ${open.version} 版的改图结果`);
    return {};
  }
  // The versions of the open material, newest first, with the picture they were all made from at the bottom. Each
  // version carries the picture it started from: the imported one for the first version and for anything made from
  // that, an earlier result otherwise. So the row goes once the versions left all start from a result.
  const material = open ? materialVersions(open, projects) : [];
  const firstVersion = material[0] && (!material[0].parent || material[0].parent.file === "original") ? material[0] : null;
  const originTask = firstVersion ? jobs.find(task => task.projectId === firstVersion.id) : undefined;
  const versionRows: VersionRow[] = [
    ...[...material].reverse().map(project => ({
      key: project.id, project, title: `第 ${project.version} 版`,
      note: project.prompt || "还没写指令", image: project.covers[0] ?? "",
      state: projectState(project), badge: projectBadge(project),
      drag: { projectId: project.id, file: "edited" as const, label: `第 ${project.version} 版的改图结果` },
      canContinue: project.completed > 0,
    })),
    ...(firstVersion ? [{
      key: "origin", project: firstVersion, title: "原图",
      note: firstVersion.total > 1 ? `最初导入的 ${firstVersion.total} 张贴图` : "最初导入的贴图",
      image: originTask?.originalUrl ?? "", state: "", badge: "",
      drag: { projectId: firstVersion.id, file: "original" as const, label: "最初导入的原图" }, canContinue: true,
    }] : []),
  ];
  const versionsShown = Boolean(open) && (versionsChoice === "open"
    || (versionsChoice !== "closed" && !phone && material.some(project => project.completed > 0)));
  // Which version this one starts from, and whether that one is still there to go back to.
  const parent = open?.parent ?? null;
  const parentExists = Boolean(parent) && projects.some(project => project.id === parent?.projectId);
  // The version the right-click menu belongs to, if it is open.
  const menuRow = versionMenu ? versionRows.find(row => row.key === versionMenu.key) ?? null : null;

  // A thumbnail says what is shown: what the model wears in the 3D view, or which image the flat views show. It
  // never changes the view; the tabs above do that (2026-12-20 按用户要求改，原来点数据图会切到单张).
  function chooseImage(id: Surface) {
    setSurface(id);
  }

  async function start() {
    if ((outputMode === "reuse-maps" || outputMode === "hybrid") && !canReuse) {
      setErrors([`${outputMode === "hybrid" ? "混合 PBR " : "沿用原贴图"}需要素材包里的其他贴图通道。请导入带完整贴图的 ZIP，或改选其他输出方式。`]);
      return;
    }
    await action("正在启动", async () => {
      starting.current = true;
      try {
        const result = await batchApi.start(drafts.map(task => task.id), prompt, outputMode);
        const [tasks, list] = await Promise.all([batchApi.list(), batchApi.projects()]);
        pollGeneration.current++;
        setJobs(tasks);
        setProjects(list);
        showTask(drafts[0].id);
        setNotice(`已开始处理 ${result.count} 张贴图`);
      } finally {
        starting.current = false;
      }
    });
  }

  // A finished project with failures goes again in one go; only the failed textures return to the queue. Those that
  // ran with the package's own maps can go again as 整套 PBR instead: that is what the refusal of an edit which
  // changed the picture's structure asks for, and the output mode itself cannot be changed once a project has run.
  async function retryFailed(outputMode?: "pbr") {
    const failed = projectTasks.filter(task => task.status === "failed");
    await action("正在重试", async () => {
      for (const task of failed) record(await batchApi.retry(task.id, outputMode));
      setNotice(outputMode
        ? `已将 ${failed.length} 张失败的贴图改用整套 PBR 重新加入处理`
        : `已将 ${failed.length} 张失败的贴图重新加入处理`);
    });
  }

  async function renameProject(id: string, name: string) {
    const project = await batchApi.updateProject(id, { name });
    setProjects(previous => previous.map(item => item.id === id ? project : item));
  }

  // Deleting closes the project when it is the open one. The id is read through a ref: by the time the server
  // has answered, the closure's copy may be a project that was replaced while the request was in flight.
  async function deleteProject(id: string, closeIfOpen = true) {
    await batchApi.deleteProject(id);
    setProjects(previous => previous.filter(item => item.id !== id));
    setJobs(previous => previous.filter(task => task.projectId !== id));
    if (closeIfOpen && openIdRef.current === id) { setOpenId(""); setSelectedId(""); setNotice(""); }
  }

  // A version's menu opens where the pointer is, kept inside the window.
  function openVersionMenu(row: VersionRow, x: number, y: number) {
    setConfirmVersion("");
    setVersionMenu({ key: row.key, x: Math.max(8, Math.min(x, window.innerWidth - 148)), y: Math.max(8, Math.min(y, window.innerHeight - 86)) });
  }

  // A version removed from the panel goes the way a project does, into trash/. When it was the one open, the
  // newest one left of the same material takes its place.
  async function removeVersion(row: VersionRow) {
    setConfirmVersion("");
    const wasOpen = row.project.id === openIdRef.current;
    const left = versionRows.filter(item => item.key !== "origin" && item.key !== row.key);
    try {
      await deleteProject(row.project.id, false);
      if (wasOpen) {
        if (left.length) openProject(left[0].project.id);
        else { setOpenId(""); setSelectedId(""); setNote(""); }
      }
      setNotice(`已删除${row.title}，贴图和结果移到了数据目录的 trash 文件夹`);
    } catch (error) {
      setErrors([errorText(error)]);
    }
  }

  // A texture leaves an unstarted project; the project itself goes when that was its last one.
  async function removeTask(id: string) {
    try {
      await batchApi.remove(id);
      pollGeneration.current++;
      setJobs(previous => previous.filter(task => task.id !== id));
      const rest = projectTasks.filter(task => task.id !== id);
      if (rest.length) { if (selectedId === id) showTask(rest[0].id); }
      else { setOpenId(""); setSelectedId(""); setProjects(await batchApi.projects()); }
    } catch (error) {
      setErrors([errorText(error)]);
    }
  }

  const progress = open ? `${open.total - running}/${open.total}` : "";

  // Only cards that are still listed, and have something to download, stay picked; leaving 项目 lets the pick go.
  useEffect(() => { if (page !== "projects") setPickedIds([]); }, [page]);
  const downloadable = projects.filter(item => item.downloadUrl);
  const picked = pickedIds.filter(id => downloadable.some(item => item.id === id));
  const allPicked = picked.length > 0 && picked.length === downloadable.length;
  const tooMany = picked.length > maxBatchProjects;
  function togglePick(id: string) {
    setPickedIds(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]);
  }

  return (
    <div className="studio-shell">
      <header className="studio-header">
        <div className="studio-path">
          <button className="wordmark" type="button" onClick={() => setPage("home")} aria-label="PBRMAX 工作台">
            <span className="brand-mark"><Layers3 size={18} strokeWidth={2.1} /></span><strong>PBRMAX</strong>
          </button>
          <span className="path-divider" aria-hidden="true" />
          <h1>{view === "home" ? "案例" : view === "create" ? "生成" : "项目"}</h1>
          {view === "projects" && projects.length > 0 && <span className="path-count">{projects.length} 个</span>}
        </div>
        {/* What is picked on 项目, and what can be done with it: everything at once, the download, or nothing. */}
        {view === "projects" && picked.length > 0 && (
          <div className="studio-pick" role="group" aria-label="一起下载">
            <span aria-live="polite">已选 {picked.length} 个</span>
            {tooMany && <span className="pick-limit">一次最多下载 {maxBatchProjects} 个</span>}
            <button type="button" className="batch-button quiet" aria-pressed={allPicked}
              onClick={() => setPickedIds(allPicked ? [] : downloadable.map(item => item.id))}>{allPicked ? "取消全选" : "全选"}</button>
            <a className="batch-button" aria-disabled={tooMany} href={tooMany ? undefined : batchApi.downloadProjects(picked)}>
              <ArrowDownToLine size={14} /> 下载 ZIP</a>
            <button type="button" className="icon-action" aria-label="取消选择" title="取消选择" onClick={() => setPickedIds([])}><X size={14} /></button>
          </div>
        )}
      </header>

      <input hidden ref={fileInput} type="file" multiple accept="image/png,image/jpeg,image/webp,.zip,application/zip"
        onChange={event => { void importFiles(event.currentTarget.files); event.currentTarget.value = ""; }} />
      <input hidden ref={replaceInput} type="file" accept="image/png,image/jpeg,image/webp"
        onChange={event => { void replacePicked(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />

      <main className={`studio-grid ${view === "home" || view === "projects" ? "is-wide" : ""}`}>
        <nav className="studio-rail" aria-label="工作区导航">
          <button type="button" aria-label="Home" title="Home" aria-pressed={view === "home"}
            onClick={() => setPage("home")}><House size={18} /></button>
          <span className="rail-divider" aria-hidden="true" />
          <button type="button" aria-label="生成" title="生成" aria-pressed={view === "create"}
            onClick={() => { setPage("create"); setLibrary(false); }}><Box size={18} /></button>
          <button type="button" aria-label="项目" title="项目" aria-pressed={view === "projects"}
            onClick={() => setPage("projects")}><Folders size={18} /></button>
          {/* The tour of the create page, again for whoever wants it. */}
          <button type="button" aria-label="新手引导" title="再看一遍新手引导"
            onClick={() => { setPage("create"); setTourRun(tourRun + 1); }}><CircleHelp size={18} /></button>
        </nav>

        {view === "create" && <aside className="studio-inspector" aria-label="批量设置">
          <div className="inspector-top">
            {open ? <ProjectName project={open} onRename={name => renameProject(open.id, name)} /> : <h2>贴图生成器</h2>}
            <span>{!open ? "未新建项目" : !open.started ? `${drafts.length} 张待处理`
              : running ? `处理中 ${progress}` : open.failed ? `${open.completed}/${open.total} 已完成` : "已完成"}</span>
          </div>
          {/* A version of a material says which one it starts from, with a way back to that one. */}
          {open && (parent || material.length > 1) && <p className="lineage">
            <span>{parent ? `第 ${open.version} 版 · 起点是${parent.file === "original" ? "原图" : `第 ${parent.version} 版的改图结果${parentExists ? "" : "（那一版已删除）"}`}` : `第 ${open.version} 版`}</span>
            {parent && parentExists && parent.file === "edited" && <button type="button" className="text-action" onClick={() => openProject(parent.projectId)}>查看第 {parent.version} 版</button>}
          </p>}
          <div className="inspector-scroll">
            <section className="inspector-group" data-tour="input">
              <div className="inspector-heading"><h3>输入贴图</h3>
                <button type="button" className="text-action" onClick={() => setLibrary(true)}>示例材质 <ArrowUpRight size={12} /></button>
              </div>
              <button type="button" className={`drop-zone ${dragging || dragLabel ? "dragging" : ""}`} disabled={Boolean(busy)}
                onClick={() => fileInput.current?.click()}
                onDragOver={event => { event.preventDefault(); if (busy) return; if (versionDrag.current) setDragLabel(versionDrag.current.label); else setDragging(true); }}
                onDragLeave={() => { setDragging(false); setDragLabel(""); }}
                onDrop={event => {
                  event.preventDefault();
                  setDragging(false); setDragLabel("");
                  const taken = versionDrag.current;
                  versionDrag.current = null;
                  if (busy) return;
                  // A version let go here starts the next one; anything else is a file and founds a project.
                  if (taken) void deriveVersion(taken); else void importFiles(event.dataTransfer.files);
                }}>
                <span className="drop-icon"><Upload size={17} /></span>
                <strong>{dragLabel ? `松手：以${dragLabel}为起点` : "选择或拖入贴图 / ZIP"}</strong>
                <span>{dragLabel ? "新建下一版，指令重新写" : "拖入即新建项目"}</span>
              </button>
            </section>

            <section className="inspector-group">
              <div className="inspector-heading">
                <h3><label htmlFor="batch-prompt">修改指令</label></h3>
                {!started && <button type="button" className="text-action"
                  onClick={() => { setObjectText(samplePrompt); setVars(noVars); }}>示例指令</button>}
              </div>
              {/* Once the project has run, the box holds the sentence that was sent. */}
              <textarea id="batch-prompt" className="batch-field" rows={4} maxLength={2000} data-tour="instruction"
                value={started ? open?.prompt ?? "" : objectText} readOnly={started} onChange={event => setObjectText(event.target.value)}
                placeholder="写这张贴图是什么、要改成什么。例如：混凝土方砖改成赤陶砖" />
              {!started && <>
                <div className="prompt-vars" role="group" aria-label="可选的变量">
                  <div className="var-grid">
                    <label className="var-field"><span>颜色</span>
                      <input type="text" value={vars.color} maxLength={40} placeholder="不指定，如 深靛蓝" onChange={event => pick("color", event.target.value)} /></label>
                    <label className="var-field"><span>光洁度</span>
                      <select value={vars.finish} onChange={event => pick("finish", event.target.value as Finish)}>
                        {finishOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
                    <label className="var-field"><span>磨损</span>
                      <select value={vars.wear} onChange={event => pick("wear", event.target.value as Wear)}>
                        {wearOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
                    <label className="var-field"><span>排布尺度</span>
                      <select value={vars.layout} onChange={event => pick("layout", event.target.value as Layout)}>
                        {layoutOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
                    <label className="var-field"><span>风格</span>
                      <select value={vars.style} onChange={event => pick("style", event.target.value as Style)}>
                        {styleOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
                  </div>
                  <div className="var-field"><span>污渍附着</span>
                    <div className="var-chips">
                      {dirtOptions.map(option => <button key={option.id} type="button" className="var-chip" aria-pressed={vars.dirt.includes(option.id)}
                        onClick={() => pick("dirt", vars.dirt.includes(option.id) ? vars.dirt.filter(id => id !== option.id) : [...vars.dirt, option.id])}>
                        {option.label}</button>)}
                    </div></div>
                  {vars.layout === "custom" && <input className="var-text" type="text" aria-label="排布和尺度怎么改" value={vars.layoutText} maxLength={120}
                    placeholder="例如：方砖改成两倍大，砖缝宽度不变" onChange={event => pick("layoutText", event.target.value)} />}
                </div>
                {/* Each note is a choice the pipeline was measured not to deliver as asked. */}
                <ul className="var-notes">
                  {vars.wear === "add" && <li>加重的裂纹和缺角主要出现在颜色图里，法线里的起伏会偏弱。</li>}
                  {metalAsked && <li>现在的输出没有金属度贴图，金属的反光做不出来。</li>}
                  {reflectionAsked && <li>倒影会被画进贴图。只写光洁度，例如「高度光亮」。</li>}
                  {vars.style && <li>风格只改颜色图，贴图通道仍按写实材质推断。</li>}
                </ul>
                {prompt !== objectText.trim() && <p className="prompt-result"><span>发送的指令</span>{prompt}</p>}
              </>}
            </section>

            {/* 整套 PBR is the one way, so it is not asked. The two that keep a package's own maps are a choice only
                while there are such maps; a project that ran with one of them keeps saying which. */}
            {reuseOffered && <section className="inspector-group">
              <h3 className="field-label" id="output-mode-label">输出方式</h3>
              <div className="compact-tabs output-tabs" role="group" aria-labelledby="output-mode-label">
                <button type="button" aria-pressed={outputMode === "pbr"} disabled={started} onClick={() => setOutputMode("pbr")}>整套 PBR</button>
                <button type="button" aria-pressed={outputMode === "reuse-maps"} disabled={started}
                  onClick={() => setOutputMode("reuse-maps")}>沿用原贴图</button>
                <button type="button" aria-pressed={outputMode === "hybrid"} disabled={started}
                  onClick={() => setOutputMode("hybrid")}>混合 PBR</button>
              </div>
              {outputMode !== "pbr" && <p className="processing-route">
                {outputMode === "hybrid"
                  ? "底色和粗糙度重新生成，法线、高度、环境遮蔽沿用素材包原有的。适合变湿、换色、清洁这类几何不变的修改；画面结构变了的修改会被拒绝。"
                  : "保留素材包原有的贴图，只换成改过的底色。适合只改颜色；画面结构变了的修改会被拒绝。"}
              </p>}
            </section>}
            {(outputMode === "pbr" || outputMode === "hybrid") && !started && status?.comfy && <ComfyNotice comfy={status.comfy} />}
          </div>

          <div className="inspector-footer" data-tour="generate">
            {status?.mode === "demo" && <p className="action-note">演示模式：结果由本地模拟生成</p>}
            {serverError && <div className="batch-alert" role="alert">{serverError}</div>}
            {status?.imageConfigError && <ImageSetupNotice setup={status.imageSetup} message={status.imageConfigError} />}
            {status?.dataError && <div className="batch-alert" role="alert">{status.dataError}</div>}
            {errors.length > 0 && <ul role="alert" className="batch-alert error-list">{errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}
            {busy && <p role="status" className="action-note">{busy}…</p>}
            {note && !busy && !note.tone && <p role="status" className="action-note">{note.text}</p>}
            {/* One button for the project's stage: start it, wait for it, run the failures again, or take the results. */}
            {running > 0 ? <button type="button" className="batch-button primary" disabled>
              <LoaderCircle size={16} className="spinning" /> 处理中 {progress}
            </button> : finished ? (open.failed > 0
              ? <>
                {switchable && <button type="button" className="batch-button" disabled={Boolean(busy)}
                  onClick={() => void retryFailed("pbr")}><Sparkles size={15} /> 改用整套 PBR 重试</button>}
                <button type="button" className="batch-button primary" disabled={Boolean(busy)} onClick={() => void retryFailed()}>
                  <RotateCcw size={15} /> 重试失败项（{open.failed}）
                </button>
              </>
              : <a className="batch-button primary" href={open.downloadUrl ?? batchApi.download()}>
                <ArrowDownToLine size={16} /> 下载项目 ZIP（{open.completed}）
              </a>)
              : <button type="button" className="batch-button primary" onClick={() => void start()}
                disabled={!drafts.length || !prompt.trim() || !status || Boolean(status.imageConfigError) || Boolean(busy)}>
                {busy === "正在启动" ? <LoaderCircle size={16} className="spinning" /> : <Play size={14} fill="currentColor" />}
                生成 PBR 贴图{drafts.length > 0 ? `（${drafts.length}）` : ""}
              </button>}
          </div>
        </aside>}

        <div className={`studio-workspace ${view === "home" ? "is-home" : ""} ${view === "projects" ? "is-projects" : ""} ${view === "home" || view === "projects" || library ? "" : "is-canvas"}`}>
          {view === "home" ? (
            <section className="viewer cases-view" aria-label="案例">
              <CaseFloor />
              <div className="viewer-heading">
                <button type="button" className="batch-button quiet" onClick={() => setPage("create")}><Plus size={15} /> 开始生成</button>
              </div>
              <div className="case-list">
                <div className="cases">
                  {cases.map((item, index) => (
                    <div className="case-item" key={item.id} style={{ "--order": index } as CSSProperties}>
                      <CaseStage item={item} disabled={Boolean(busy)} onPick={() => void applyCase(item)} />
                    </div>
                  ))}
                </div>
              </div>
            </section>
          ) : view === "projects" ? (
            <section className="viewer projects-view" aria-label="项目列表">
              {projects.length === 0 ? (
                <div className="projects-empty">
                  <p>还没有项目。导入贴图后会自动新建一个。</p>
                  <button type="button" className="batch-button" onClick={() => setPage("create")}><Plus size={15} /> 去生成</button>
                </div>
              ) : (
                <div className="project-list">
                  {projects.map(project => <ProjectCard key={project.id} project={project}
                    picked={picked.includes(project.id)} pickable={Boolean(project.downloadUrl)}
                    onOpen={() => openProject(project.id)} onPick={() => togglePick(project.id)}
                    onRename={name => renameProject(project.id, name)} onDelete={() => deleteProject(project.id)} />)}
                </div>
              )}
            </section>
          ) : (<>
            <section className={`viewer ${library ? "" : "is-canvas"}`} aria-label={library ? "示例材质" : "材质预览"} data-tour="viewer">
              {library ? (
                <>
                  <div className="viewer-heading">
                    <div className="viewer-name"><h2>示例材质</h2><p>ambientCG · CC0</p></div>
                    <div className="viewer-actions">
                      <button type="button" className="batch-button quiet" onClick={() => setLibrary(false)}><ArrowLeft size={14} /> 返回预览</button>
                      <button type="button" className="batch-button quiet" onClick={() => importSamples(samples)}
                        disabled={Boolean(busy) || !status}><Plus size={15} /> 导入 CC0 示例</button>
                    </div>
                  </div>
                  <div className="material-library">
                    {samples.map(item => <button type="button" className="library-card" key={item.id} onClick={() => showSample(item)}>
                      <img src={item.color} alt="" /><span>{item.name}<ArrowUpRight size={15} /></span>
                    </button>)}
                  </div>
                </>
              ) : (
                <>
                  <div className="viewer-top">
                    <div className="compact-tabs view-tabs" aria-label="预览方式">
                      <button type="button" aria-pressed={viewMode === "material"}
                        onClick={() => setViewMode("material")}><Box size={15} /> 3D 材质</button>
                      <button type="button" aria-pressed={viewMode === "single"} onClick={() => setViewMode("single")}><ImageIcon size={15} /> 单张</button>
                      <button type="button" aria-pressed={viewMode === "tiled"} onClick={() => setViewMode("tiled")}><Grid2X2 size={15} /> 2×2 平铺</button>
                    </div>
                    {/* The versions of the material, listed like the layers of an image. */}
                    <div className="compact-tabs versions-toggle">
                      <button type="button" aria-pressed={versionsShown} aria-label="版本"
                        title={versionsShown ? "收起右边的版本面板" : "这个材质的每一版。把一版拖到「输入贴图」，就能在它的基础上接着改"}
                        onClick={() => setVersionsChoice(versionsShown ? "closed" : "open")}><Layers3 size={15} /></button>
                    </div>
                  </div>

                  {selected?.error && <div role="alert" className="batch-alert viewer-alert">{selected.error}</div>}
                  {note && note.tone && !busy && <div role="status" className={`viewer-note ${note.tone}`}>
                    {note.tone === "done" ? <Check size={14} strokeWidth={2.4} /> : <CircleAlert size={14} />}{note.text}
                  </div>}
                  <div className={`preview-stage ${viewMode === "material" ? "is-material" : "is-flat"}`}
                    onPointerDown={viewMode === "material" ? () => setHinted(true) : undefined}>
                    {viewMode === "material" ? <>
                      <Suspense fallback={<div className="material-fallback"><LoaderCircle size={20} className="spinning" /></div>}>
                        <MaterialViewport
                          key={label} color={materialColor} hideColor={false} normal={wornMaps.normal}
                          height={wornMaps.height} roughness={wornMaps.roughness} ao={wornMaps.ao}
                          normalY={selected && status?.mode === "live" && selected.outputMode === "pbr" ? -1 : 1}
                          shape={shape} repeat={repeat} reset={reset} label={label} onFlat={setFlatModel}
                          environment={environment} environmentBackground={environmentBackground}
                          onEnvironmentReady={environmentReady} onEnvironmentError={reportEnvironment}
                        />
                      </Suspense>
                    </> : current.url && <Preview key={current.url} url={current.url} label={current.label} tiled={viewMode === "tiled"} />}
                    {/* One small readout between the floating controls; a texture's name is on its thumbnail. */}
                    <div className="stage-readout">
                      {!selected && <a href={sample.source} target="_blank" rel="noreferrer">CC0 示例材质 <ArrowUpRight size={11} /></a>}
                      <span>{selected ? `${selected.width} × ${selected.height}` : "1024 × 1024"}</span>
                      {selected && active(selected) && <span className={`task-status ${selected.status}`}><LoaderCircle size={11} className="spinning" />{stages[selected.status]}</span>}
                      {viewMode === "material" && !hinted && <span className="stage-hint">拖动旋转 · 滚轮缩放</span>}
                    </div>
                  </div>

                  <div className="viewer-dock">
                    {/* With several textures the project's own thumbnails lead the toolbar: which texture, then which view of it. */}
                    {projectTasks.length > 1 && <div className="dock-textures" aria-label="项目里的贴图">
                      {projectTasks.map(task => <TextureChip key={task.id} task={task} selected={task.id === selectedId}
                        removable={!started && projectTasks.length > 1} onSelect={() => showTask(task.id)} onRemove={() => void removeTask(task.id)} />)}
                    </div>}
                    <div className="dock-maps">
                      {/* Only what exists: a map gets its thumbnail once it has been generated. */}
                      {(selected || !sample.maps) && <div className="dock-sources">
                        {sources.filter(image => image.url).map(image => <TextureTile key={image.id} image={image} selected={current.id === image.id} onSelect={() => chooseImage(image.id)} {...fileActions(image.id)} {...dragActions(image.id)} tools={mapToolsFor(image.id)} />)}
                      </div>}
                      {showMaps && <div className="dock-channels" aria-label="PBR 贴图">
                        {channelImages.filter(image => image.url).map(image => <TextureTile key={image.id} image={image} selected={current.id === image.id} onSelect={() => chooseImage(image.id)} {...fileActions(image.id)} tools={mapToolsFor(image.id)} />)}
                      </div>}
                    </div>
                    {viewMode === "material" && (
                      <div className={flatModel ? "stage-tools is-flat" : "stage-tools"} title={flatModel ? flatReasons[flatModel] : undefined}>
                        <label htmlFor="preview-shape">模型</label>
                        <select id="preview-shape" value={shape} disabled={Boolean(flatModel)} onChange={event => setShape(event.target.value as PreviewShape)}>
                          <option value="cylinder">圆柱</option><option value="sphere">球体</option><option value="tile">板材</option>
                        </select>
                        <span className="tools-divider" aria-hidden="true" />
                        <label htmlFor="preview-repeat">重复</label>
                        <input id="preview-repeat" type="range" min="1" max="4" step="1" value={repeat} disabled={Boolean(flatModel)}
                          title="贴图在模型上重复几次，用来检查接缝" onChange={event => setRepeat(Number(event.target.value))} />
                        <output htmlFor="preview-repeat">{repeat}×</output>
                        <button type="button" className="icon-action" aria-label="重置视角" title="重置视角" disabled={Boolean(flatModel)}
                          onClick={() => setReset(reset + 1)}><RotateCcw size={15} /></button>
                        <button ref={environmentButton} type="button" className="icon-action environment-button" aria-label="环境光照"
                          aria-haspopup="true" aria-expanded={environmentMenu !== null} disabled={Boolean(flatModel)}
                          title={`环境光照：${environment.label}。换一种光看这张贴图`}
                          onClick={event => {
                            const rect = event.currentTarget.getBoundingClientRect();
                            setEnvironmentMenu({ right: rect.right, top: rect.top, bottom: rect.bottom });
                          }}><Sun size={15} /></button>
                      </div>
                    )}
                    <div className="dock-actions">
                      {!selected && <button type="button" className="batch-button" onClick={() => importSamples([sample])}
                        disabled={Boolean(busy) || !status}><Plus size={15} /> 导入此材质</button>}
                      {selected?.status === "completed" && <a className="batch-button" href={batchApi.download(selected.id)}><ArrowDownToLine size={16} /> 下载 ZIP</a>}
                      {selected?.status === "failed" && <button type="button" className="batch-button" disabled={Boolean(busy)}
                        onClick={() => void action("正在重试", async () => record(await batchApi.retry(selected.id)))}><RotateCcw size={15} /> 重试任务</button>}
                    </div>
                  </div>
                  {versionsShown && <VersionsPanel rows={versionRows} openId={openId} confirming={confirmVersion} menuKey={versionMenu?.key ?? ""}
                    onClose={() => setVersionsChoice("closed")} onOpen={id => openProject(id)} onContinue={row => void deriveVersion(row.drag)}
                    onDrag={(event, row) => startVersionDrag(event, row ? row.drag : null)}
                    onMenu={openVersionMenu} onCancel={() => setConfirmVersion("")} onRemove={row => void removeVersion(row)} />}
                  {/* The menu sits outside the panel, whose blur would otherwise hold it in place. */}
                  {menuRow && versionMenu && <>
                    <div className="version-menu-backdrop" onPointerDown={() => setVersionMenu(null)}
                      onContextMenu={event => { event.preventDefault(); setVersionMenu(null); }} />
                    <div ref={versionMenuRef} className="version-menu" role="menu" aria-label={`${menuRow.title}的操作`}
                      style={{ left: versionMenu.x, top: versionMenu.y }}
                      onKeyDown={event => {
                        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                        event.preventDefault();
                        const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)")];
                        const step = event.key === "ArrowDown" ? 1 : -1;
                        items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus();
                      }}>
                      {menuRow.project.downloadUrl
                        ? <a role="menuitem" className="version-menu-item" href={menuRow.project.downloadUrl} onClick={() => setVersionMenu(null)}>
                          <ArrowDownToLine size={13} /> 导出 ZIP</a>
                        : <button type="button" role="menuitem" className="version-menu-item" disabled title="这一版还没有生成结果">
                          <ArrowDownToLine size={13} /> 导出 ZIP</button>}
                      <button type="button" role="menuitem" className="version-menu-item danger" disabled={menuRow.project.active > 0}
                        title={menuRow.project.active > 0 ? "处理中，完成后再删除" : undefined}
                        onClick={() => { setConfirmVersion(menuRow.key); setVersionMenu(null); }}><Trash2 size={13} /> 删除</button>
                    </div>
                  </>}
                  {/* The file window of a thumbnail sits at the end of the document, fixed to the window: on the toolbar
                      it would be held in place and cut off by the strip of thumbnails. */}
                  {mapTools && mapToolsList.length > 0 && mapToolsImage && createPortal(
                    <MapToolsWindow title={mapToolsImage.label} tools={mapToolsList} anchor={mapTools.anchor}
                      busy={Boolean(mapToolsActions.busy)} focusFirst={mapTools.focusFirst}
                      onEnter={stayMapTools} onLeave={leaveMapTools} onClose={closeMapTools} />, document.body)}
                  {/* The lights are listed in a window over the toolbar, by the button that opens it. */}
                  {environmentMenu && <>
                    <div className="version-menu-backdrop" onPointerDown={() => setEnvironmentMenu(null)}
                      onContextMenu={event => { event.preventDefault(); setEnvironmentMenu(null); }} />
                    <div ref={environmentMenuRef} className="environment-menu" role="menu" aria-label="环境光照"
                      style={{ left: Math.max(8, environmentMenu.right - ENVIRONMENT_MENU_WIDTH), bottom: window.innerHeight - environmentMenu.top + 8 }}
                      onKeyDown={event => {
                        if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
                        event.preventDefault();
                        const items = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled)")];
                        const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
                        items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus();
                      }}>
                      {environments.map(preset => {
                        const checked = preset.id === environment.id;
                        return <button key={preset.id} type="button" role="menuitemradio" aria-checked={checked}
                          onClick={() => { setEnvironmentId(preset.id); closeEnvironmentMenu(); }}>
                          {preset.preview ? <img src={preset.preview} alt="" /> : <span className="environment-swatch" aria-hidden="true" />}
                          <span className="environment-text"><strong>{preset.label}</strong><span>{preset.note}</span></span>
                          <Check size={13} className="environment-check" style={{ visibility: checked ? "visible" : "hidden" }} />
                        </button>;
                      })}
                      <div className="environment-separator" role="separator" />
                      <button type="button" role="menuitemcheckbox" aria-checked={environmentBackground} disabled={!environment.file}
                        title={environment.file ? "把这张天空放在模型后面；关掉只留它照出来的光" : "摄影棚没有可显示的背景"}
                        onClick={() => setEnvironmentBackground(!environmentBackground)}><ImageIcon size={14} /> 显示环境背景</button>
                    </div>
                  </>}
                </>
              )}
            </section>
          </>)}
        </div>
        <Onboarding active={view === "create"} run={tourRun} />
      </main>
    </div>
  );
}
