import type { ComfySetup, ImageSetup } from "./batchApi";

// The briefs the workbench hands to an AI coding agent, all in one place so the docs site can offer the very same
// text (scripts/build-docs-briefs.mjs writes them into docs/briefs.js): run the workbench, fill in .env, install
// ComfyUI. Each one is self-contained, says what it may not do with the key, and ends with a check the user can
// ask about.

// Getting the workbench running on this machine, before anything is configured: demo mode only, no key, no ComfyUI.
export function startBrief() {
  return [
    "请帮我把「PBRMAX 批量贴图」工作台在本机跑起来，先用演示模式确认界面正常。这一步不要配置任何密钥，也不要安装 ComfyUI，那是之后的另两份指令。",
    "",
    "一、目标",
    "1. 工作台项目目录里有 package.json、.env.example 和 server 文件夹。我已经有这个目录就告诉我路径；没有就按第二节获取代码。",
    "2. 安装依赖，用演示模式启动，按第四节验收，全部通过后告诉我完成。",
    "",
    "二、获取代码（还没有项目时）",
    "  git clone https://github.com/demozee/pbrmax-batch-texture.git",
    "  cd pbrmax-batch-texture",
    "需要 Node.js 22.9+ 和 pnpm 11。缺少时先告诉我安装方法，不要替我装到来路不明的地方。",
    "",
    "三、安装与启动",
    "  pnpm install",
    "  pnpm run dev:demo",
    "演示模式在本地模拟生成，不需要 .env、密钥和显卡。启动后工作台监听 http://127.0.0.1:4174，终端要保持运行。",
    "",
    "四、验收",
    "1. pnpm install 正常结束。",
    '2. curl -s http://127.0.0.1:4174/batch-api/status 返回的 JSON 里 mode 为 "demo"。',
    "3. 打开 http://127.0.0.1:4174 能看到 Home；进入生成页，左栏底部写着「演示模式：结果由本地模拟生成」。",
    "",
    "五、注意",
    "- 先不要创建 .env：连接公司图像接口和安装 ComfyUI 各有单独的指令，我会之后分别交给你。",
    "- 工作台只监听本机的 127.0.0.1，只能用 http://127.0.0.1:4174 或 http://localhost:4174 打开。",
  ].join("\n");
}

// A self-contained brief an AI coding agent can follow to install ComfyUI and the Tatami weights.
export function setupPrompt(comfy: ComfySetup) {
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
export function imagePrompt(setup: ImageSetup | null | undefined, message: string) {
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
