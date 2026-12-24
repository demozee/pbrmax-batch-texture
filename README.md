# PBRMAX 批量贴图

基于前端交接包的本地工作台。原有账户、管理面板和照片重建界面源码保留在项目中，当前入口直接打开批量贴图工作台。原交接说明见 [HANDOFF.md](HANDOFF.md)。

线上地址 https://demozee.github.io/pbrmax-batch-texture/ （GitHub Pages，main 分支的 `docs/`）打开的是**前台界面**：只有页面，没有工作台服务，所以导入、生成、保存都做不了。连不上服务时它会在左栏给出提示，提供「复制安装指令」「复制配置指令」「复制安装 ComfyUI 的指令」三个按钮，把指令交给 AI 编程助手，让它在这台电脑上把工作台装好跑起来。前台界面由 `node scripts/build-site.mjs` 构建（`vite build --base ./`，产物写进 `docs/` 并提交，随推送发布；只能在公开分支的 checkout 里运行，脚本遇到私有分支的示例素材会拒绝），页面里的资源路径经 src/assets.ts 的 `assetUrl` 生成，不依赖站点在域名的根目录。使用文档在同一站点的 [docs/guide/](docs/guide/)（线上是 …/guide/）：快速开始、接入公司网关、界面导览、常见问题和测试清单都在那里，另有「交给 AI 助手」一节。这些指令和前台里的按钮是同一份文本（都在 src/setupBriefs.ts，改完运行 `node scripts/build-briefs.mjs` 更新 `docs/guide/briefs.js` 和 `src/comfyRequirements.ts`）。本 README 面向开发和接手的人。

## 运行

需要 Node.js 22.9+ 和 pnpm 11。

```sh
pnpm install
pnpm run dev:demo
```

打开 [本地工作台](http://127.0.0.1:4174)。启动后进入 Home，里面是六个修改案例：每个案例是一对材质球，中间是那条指令的对话框，左边是原图、右边是结果。页面底部是 3D 视图里那块带网格的地面。点一个案例，会带着它的原图和指令进入生成页。也可以在生成页导入贴图，或在「示例材质」里一次导入全部示例。每次导入都会新建一个项目，默认以导入时间命名；在「修改指令」的主输入框里写这张贴图要改成什么，按需再选光洁度、磨损等变量，然后点「生成 PBR 贴图」，得到整套贴图通道。导入带完整贴图的 ZIP 后，可以改用「沿用原贴图」或「混合 PBR」。项目在左栏「项目」里统一管理（顶栏写着有多少个）：可以重命名、删除，点开逐张查看和下载，也可以勾选几个一起下载成一个 ZIP；跑完的项目带对勾标记，打开时画布上方提示「生成完成」。演示模式在本地模拟两步生成，支持文件导入、状态刷新、预览和 ZIP 导出。演示结果以 `demo` 标记。

第一次进入生成页会出现四步的新手引导：拿一张贴图、写一句话、生成、查看和下载，看完或跳过之后不再出现。左栏导航最下面的「?」可以再看一遍。

## 启用 Nano Banana 和 Tatami

1. 复制 `.env.example` 为 `.env`，填入 `GEMINI_API_KEY`。默认模型为 `gemini-nano-banana-3`。用公司网关时再按「使用公司图像 API」一节填 `GEMINI_BASE_URL` 和 `GEMINI_API_PROTOCOL`。没填好时工作台照常启动，生成页左栏底部会说明缺什么；「复制配置指令」会生成一段自包含的说明，交给 AI 编程助手去填写 `.env`，它和 ComfyUI 的「复制安装指令」是两份不同的指令。
2. 安装 ComfyUI 和 Tatami 权重（需要 NVIDIA 显卡的机器）。在项目目录运行 `python scripts/install_comfy_tatami.py`：脚本安装最新版 ComfyUI（默认装到用户目录下的 `comfy-tatami`），下载约 30 GB 权重（依次走 huggingface.co、hf-mirror.com 和魔搭 modelscope.cn，开始前先探测哪条线路通，可断点续传），再逐个核对文件。ComfyUI 需要 Python 3.12–3.14，脚本找不到时会给出安装方法。已经装好 ComfyUI 的机器加 `--weights-only`。装完按屏幕提示启动 ComfyUI，再用 `python scripts/install_comfy_tatami.py --check` 确认节点和权重齐全。把 `.env` 里的 `COMFY_URL` 指向该实例（本机默认 `http://127.0.0.1:8188`；局域网里的机器填它的 IP，ComfyUI 启动时加 `--listen 0.0.0.0`）。工作台会检测 ComfyUI：没有连接或缺少节点、权重时，在「输出方式」下方提示；也可以用「复制安装指令」生成一段自包含的说明，交给 AI 编程助手去完成安装。项目内已包含从官方模板转换的 API 工作流，保存节点按原格式保留 16 位 Height PNG。工作台启动批次前会检查 ComfyUI 节点和可枚举的模型文件。
3. 停止演示进程，在项目目录运行 `pnpm run dev`。构建后可用 `pnpm run build` 和 `pnpm start` 启动，`pnpm run start:demo` 是它的演示模式。默认监听本机的 `127.0.0.1:4174`，只应答 `127.0.0.1` 和 `localhost` 这两个地址。

密钥由 Node 服务端读取。演示和真实任务分别写入 `data/demo` 和 `data/live`。服务逐套执行任务，记录已完成的改图和 ComfyUI 任务编号。贴图生成失败后可重试，已保存的改图会继续使用。记录文件一时写不进去时任务照常执行，能写之后自己补记；记录文件损坏时服务照常启动，把坏文件放到一旁，并在左栏说明。

## 换一台电脑运行

仓库里只有代码、文档和内置示例。`.env`（网关地址和密钥）和 `data/`（贴图与结果）不进仓库，每台电脑要单独处理：

1. 安装 Node.js 22.9+ 和 pnpm 11，在项目目录运行 `pnpm install --frozen-lockfile`。
2. 复制 `.env.example` 为 `.env`，填入公司网关地址和密钥。真实模式要求这台电脑能访问公司网关。
3. 运行 `pnpm run dev`，打开 [本地工作台](http://127.0.0.1:4174)。只想看界面时用 `pnpm run dev:demo`，不需要 `.env`，在 cmd、PowerShell、Git Bash 里都能直接运行。
4. 测「整套 PBR」时按上一节安装 ComfyUI 和权重，需要 Python 3.12–3.14。

### 只在另一台电脑上跑 ComfyUI（局域网模式）

工作台和 `.env` 留在原来的电脑，ComfyUI 装在带显卡的电脑上，两台在同一个局域网：

1. 显卡电脑上只需要 Python 3.12–3.14 和本项目。`git clone` 后运行 `python scripts/install_comfy_tatami.py`，不需要 `.env`、Node.js 或 pnpm。
2. 启动 ComfyUI 时在脚本最后打印的那条命令后面加上 `--listen 0.0.0.0 --port 8188`。Windows 第一次会弹出防火墙询问，勾选专用网络并点允许；没有弹窗时在管理员 PowerShell 里运行 `New-NetFirewallRule -DisplayName "ComfyUI 8188" -Direction Inbound -Protocol TCP -LocalPort 8188 -Action Allow`。
3. 查显卡电脑的局域网地址：Windows 运行 `ipconfig`，看「IPv4 地址」；macOS 运行 `ipconfig getifaddr en0`；Linux 运行 `hostname -I`。
4. 在工作台所在电脑的 `.env` 里设置 `COMFY_URL=http://<那个地址>:8188`，然后重启工作台。这个地址只在启动时读取。
5. 验证：在显卡电脑上运行 `python scripts/install_comfy_tatami.py --check`；再打开工作台，「输出方式」下面不再出现 ComfyUI 的提示，就说明连上了。

ComfyUI 没有登录验证，`--listen 0.0.0.0` 会让同一个局域网里的任何设备都能调用它，只在可信的网络里这样做。一张贴图处理超过 30 分钟会被工作台判为超时，需要时在 `.env` 里用 `COMFY_TIMEOUT_MS`（毫秒）调大。

## 使用公司图像 API

如果公司网关提供 Gemini 的 `/v1beta/models/{模型}:generateContent`，在本地 `.env` 中填入以下配置。Base URL 使用网关根地址，服务端用 Bearer 认证并发送改图请求。

```dotenv
PBR_MODE=live
PBR_IMAGE_PROVIDER=gemini
GEMINI_BASE_URL=https://your-gateway.example
GEMINI_API_PROTOCOL=generate-content
GEMINI_MODEL=gemini-nano-banana-3
GEMINI_API_KEY=填入本地有效密钥
COMFY_URL=http://127.0.0.1:8188
```

如果公司通过 Magpie 管理供应商，在 Magpie 中添加公司的 API 来源并选中支持图片编辑的模型。使用 Magpie 的 `/v1/models?kind=image` 查看完整模型 ID。将 `PBR_IMAGE_PROVIDER` 改为 `magpie`，填写 `MAGPIE_URL` 与 `MAGPIE_MODEL`。远程 Magpie 另需 `MAGPIE_API_KEY`。改图使用 Magpie 的 `/v1/images/edits`。若模型仅接受特定尺寸，可设置 `MAGPIE_IMAGE_SIZE`。 [Magpie 模型目录和接入说明](https://usemagpie.ai/docs/integrate#models) · [Magpie 图片编辑接口](https://usemagpie.ai/docs/images)

配置没填好时（缺密钥、地址或模型名），工作台照常启动，生成页左栏底部提示缺什么。「复制配置指令」生成一段说明，交给 AI 编程助手按上面的格式填写本机的 `.env`；说明里只有接口类型、网关地址、模型名和密钥是否已填，不带密钥。改完 `.env` 要重启工作台才生效。

## 修改指令怎么写

修改指令分两层。主输入框写这张贴图是什么、要改成什么；下面六项是可选的变量：颜色、光洁度、磨损、污渍附着、排布尺度、风格。主输入框里只写一个名称（例如「赤陶砖」）时，发送的是「把这张贴图的材质改成赤陶砖」；写的是完整的句子就原样发送。每个变量按固定的一种说法接在句子后面，所以同一个选择每次发出的措辞都一样。输入框下方的「发送的指令」实时显示拼好的整句，变量下面按当前的选择给出提醒。修改指令随项目自动保存，刷新后原样恢复；项目开始后输入框锁定，显示当时发送的整句。

贴图通道是由改图反推出来的，指令写得具体，结果才稳定。各个选项来自同一张混凝土方砖（原包粗糙度均值 0.66）上的实测：

- 光洁度：不指定、哑光、缎面、高度光亮、湿润。生成的粗糙度均值依次是：不指定 0.66–0.78（换材质时接近原图，做旧或加污渍后偏哑），哑光 0.77，缎面 0.59，高度光亮 0.52，湿润 0.45。Tatami 按改图的观感推断粗糙度，想要确定的值就把光洁度选上。只写光洁度，不描述反射出了什么：写「抛光、能映出周围环境的反射」是 0.42，但改图里画进了窗格倒影。
- 磨损：保持原样、去掉（翻新）、加重（做旧）。加重的裂纹和缺角主要出现在颜色图里，生成的法线里起伏偏弱。要保留原有起伏时用「混合 PBR」。
- 污渍附着：灰尘、泥点、油污、水渍、青苔、霉斑，可多选。除油污外都只改颜色，粗糙度均值 0.76–0.78；油污会带出光泽，整张均值 0.49，9.6% 的面积低于 0.4。
- 排布尺度：保持不变、自定义。实测「砖缝保持原来的位置和宽度」写不写，排布都保持原样，所以默认是不指定。要改尺度时在自定义里写具体的，例如「方砖改成两倍大，砖缝宽度不变」，改图里确实变成 2×2。
- 风格：手绘、卡通。只改颜色图，贴图通道仍按写实材质推断，选卡通后粗糙度仍是 0.66。
- 颜色用具体的名字或色号，不用「好看一点」这类说法。
- 金属：现在的输出没有金属度贴图。写「铸铁板」只改颜色，粗糙度 0.73，金属的反光做不出来。

## 沿用原贴图

只改颜色的修改可以保留素材包里原来的贴图。导入带完整贴图的 ZIP（底色图和法线、粗糙度、高度、AO 等放在同一个文件夹里，文件名开头相同）后，输出方式多出「沿用原贴图」。改图完成后，工作台把结果对回原图的像素尺寸，再配上原包的贴图导出，不需要 ComfyUI。

工作台会比较改图结果和原图的结构。修改改变了画面结构时（例如木纹改大理石、除锈改不锈钢），任务会失败并提示改用「整套 PBR」，改图本身仍然可以查看；这时左栏有「改用整套 PBR 重试」，点它不必重新导入素材包。做旧这类结构没变、材质感变了的修改会通过检查，粗糙度是否适用需要自己判断。 [对齐与判定的实现](server/align.mjs)

## 混合 PBR

和「沿用原贴图」一样，导入带完整贴图的 ZIP 后才出现在输出方式里。底色和粗糙度由 Tatami 按改图重新生成，法线、高度、环境遮蔽沿用素材包原来的贴图。Tatami 估计的法线起伏通常比扫描件弱：实测一张干泥地，原包法线的起伏标准差是 18.3，Tatami 生成的是 5.1。几何没有变化的修改（变湿、换色、清洁）用这个模式，既保留原有起伏，又得到新的颜色和光泽。

它和「沿用原贴图」用同一套对齐和安全检查：只用于带完整贴图的 ZIP，改图会对回原图网格，画面结构变了的修改会被拒绝。它需要 ComfyUI，只运行工作流里底色和粗糙度两条链路。原图大于 2K 时按 2K 送入 Tatami，结果再放大回原图尺寸。

## 输入和输出

- 一次可选择或拖入图片和 ZIP。支持静态 PNG、JPG、WebP，单图上限 256 MB 和 8K（8192 × 8192）。ZIP 文件上限 1 GB，每包最多导入 60 张贴图，导入图片解压后合计上限 1 GB。超过 4K 的贴图在工作台里按 2K 预览显示，下载和导出不受影响。
- ZIP 中的 BaseColor、Albedo、Color 等底色图和普通图片会成为项目里的贴图，按名称识别出的法线、粗糙度、高度等通道不会各成一张贴图，而是原样留在所属底色图的目录里，供「沿用原贴图」使用。包内有部分图片读不出来时，可以继续处理已成功导入的图片。内置示例自带 CC0 许可。
- 预览区是一块无边框的 3D 画布，视图切换悬浮在右上角，贴图通道、模型、重复和光照控件悬浮在底部。示例材质库从「输入贴图」右侧的「示例材质」进入，点一张卡片即可预览，也可以一次导入全部示例。3D 视图带环境反射、投影和地面网格，支持旋转和缩放材质，切换圆柱／球体／板材，以及调整纹理重复次数（贴图在模型上重复几次，用来看接缝，对任何贴图都生效）。工具条右端的 ☼ 可以换成晴天、阴天或夜晚的室外光，见下面的「换一种光看」。3D 视图显示不了模型、退成平面图时（浏览器不支持，或这张图没加载出来），这几个控件置灰，鼠标停上去能看到原因。可切换单张或 2×2 平铺，并逐个查看已生成的贴图通道。点底部任何一个通道缩略图都留在当前视图：3D 下只换模型上显示的贴图，视角不变；平面视图下换成那张图。
- 修改指令应用于这个项目里的全部贴图。真实模式先请求图像 API 返回方形纹理（固定 2048×2048，非方图输入会被补全成方图而不是拉伸），再由 Tatami 运行生成贴图通道，通道和改图结果同尺寸，原图更大时也不会被放大或拉伸。平铺预览用于检查接缝，需要修边的输入可在编辑后重新导入。要使用 Nano Banana Pro，将 `GEMINI_MODEL` 设为供应商目录中对应的模型 ID，Google 官方 ID 为 `gemini-3-pro-image`。 [Nano Banana Pro 模型说明](https://aistudio.google.com/docs/models/gemini-3-pro-image)
- 下载的文件按材质命名：`PBRMAX_[项目名_]材质_时间_分辨率_贴图类型.png`，例如 `PBRMAX_调研_锈迹_Metal064_20261220-1810_2K_Roughness.png`。时间是项目在列表里显示的那个；分辨率是文件的实际尺寸（1024 是 1K，2048 是 2K，其余写像素数）；贴图类型是 `Edited`（改图结果）、`BaseColor`、`Normal`、`Displacement`、`Roughness`、`AO`。项目名只在给项目改过名时出现。每张贴图的文件放在以同一名字命名的文件夹里，旁边是 `material.json`；在「项目」里勾选几个一起下载时，每个项目再套一层自己的文件夹。
- PBR 任务包含改图结果和五个通道。沿用原贴图任务输出对回原尺寸的改图结果、底色和素材包原有的贴图通道（转成 PNG）。混合 PBR 任务输出对回原尺寸的改图结果、素材包原有的贴图通道和重新生成的底色、粗糙度。`material.json` 的 `mapGenerator` 写明贴图通道是谁生成的（`Comfy Tatami`、`source-package` 或 `Comfy Tatami + source-package`），`generatedMaps` 和 `reusedMaps` 分别列出两部分。三种输出都支持按贴图或按项目下载；在「项目」里勾选几个项目再点顶栏的「下载 ZIP」，它们会打成一个包（一次最多 300 个）。
- `material.json` 是 PBRMAX 的材质说明，只写 PBRMAX 自己的信息：产品和格式版本（`product`、`format`、`formatVersion`）、材质名和项目名（`name`、`project`）、创建时间（`createdAt`，带时区）、分辨率（`resolution`）、每个文件的文件名、色彩空间和位深（`files`，位深和尺寸是从文件里读出来的）、生成的贴图通道（`maps`）、指令（`prompt`）、演示还是真实（`mode`）、输出方式（`outputMode`）、改图模型、提供改图服务的一方和贴图生成方式（`imageEditor`、`imageProvider`、`mapGenerator`）、改图对回原图时的拉伸和结构相关度（`editAlignment`，只有沿用原贴图和混合 PBR 有）以及版本（`version`，从别的版本接着改的还有 `previousVersion`）。不写来源网址、许可和原始文件名。

## 单独下载和替换贴图

生成完成后，底部工具条上的「改图结果」和五个通道，每一张都能单独处理。鼠标停在缩略图上，缩略图上方浮出一个小面板，里面有「下载」和「上传」两个按钮，鼠标移过去点就行；移开或按 Esc 收起。点一下已经选中的缩略图，面板会留着，点别处再关；触屏上也是这样点。

- 下载得到的就是生成的那一个文件，文件名和它在 ZIP 里的相同。
- 在本地修好一张（比如擦掉高度图上的接缝、把粗糙度调匀）后点「上传」传回来，预览、项目封面和下载的 ZIP 都改用这张。缩略图上会标「已替换」，点这个标记就恢复成生成的结果。
- PNG 按原样保存，16 位的高度图不会降成 8 位；JPG 和 WebP 会转成 PNG。单张上限 256 MB 和 8K。原始贴图只用于生成，不能替换。
- 替换过的文件列在 `material.json` 的 `replacedFiles` 里。

## 在结果上继续改

一个材质的每一次生成是一个「版本」。有了结果之后，预览区右上角的「版本」会自己展开，像图层面板一样列出这个材质的每一版，最下面是最初的原图（最初一版删掉以后，剩下的各版都是从结果改出来的，这一行就不再显示）。

- 点一版，画布和左栏切到那一版。预览方式（3D 材质 / 单张 / 2×2 平铺）和选中的缩略图保持不变，可以在同一个视图里逐版对比；新一版还没有那个通道时，先显示它的输入图。打开别的材质的项目时回到「3D 材质」。
- 把一版拖到左边的「输入贴图」，就新建了下一版：它的输入是这一版的改图结果，指令重新写。鼠标停在一版上也有「接着改」按钮；工具条上的「改图结果」「原始贴图」缩略图同样可以拖过去，从那一张接着改。
- 下一版默认整套 PBR，五个通道全部重新生成；上一版里替换过的贴图不会带过去。
- 左栏写明这一版从哪一版来，可以点回去；那一版删掉以后只剩说明，并注明已删除。项目列表里每一版是一张卡片，名称默认带「· 第 N 版」。
- 在一版上点右键，可以「导出 ZIP」或「删除」。删除先在这一行里问一句，确认后才删，正在生成的版本不能删；删掉的版本和项目列表里删除的项目一样，移到数据目录的 `trash` 文件夹，不直接抹掉。删掉正开着的一版会切到剩下的最新一版。

面板悬浮在画布上层，打开或收起时模型和图片都停在原位，不会左右跳动；挡住想看的地方时把它收起即可。面板会记住开合的选择；手机宽度下默认收起。

## 换一种光看

3D 视图默认用摄影棚的中性柔光。工具条右端的 ☼ 按钮可以换成室外的光，看贴图在真实环境里是什么样子：

- **晴天 · 室外**：正午的直射光和蓝天，投影清楚，最容易看出凹凸和粗糙度的差别。
- **阴天 · 室外**：柔和的漫射光，没有明显的投影，看颜色最准。
- **夜晚 · 室外**：星空、远处的灯光和淡淡的月光，看贴图在夜里的样子。
- **摄影棚**：原来的中性柔光。

三种室外光各是一张全景天空图（HDRI），既照亮模型，也显示在模型后面。不想要背景时，把面板里的「显示环境背景」关掉，光照不变。选过的光会记住，下次打开还是这一种；某一张天空图加载不出来时会提示，并沿用原来的光照。

天空图来自 [Poly Haven](https://polyhaven.com/hdris)，采用 CC0 1.0，可以自由使用和再分发： [Kloofendal 43d Clear](https://polyhaven.com/a/kloofendal_43d_clear) · [Kloofendal Overcast](https://polyhaven.com/a/kloofendal_overcast) · [Moonless Golf](https://polyhaven.com/a/moonless_golf)。每张是 1024×512 的 Radiance HDR（约 1.5 MB），放在 `public/hdri`，只在选到时加载一次。要增减或替换：把 `.hdr` 文件放进 `public/hdri`，在 `src/environments.ts` 里加一项，再运行 `node scripts/render-hdri-thumbs.mjs public/hdri` 生成面板里的小预览图。

示例素材和案例原图来自 ambientCG，采用 CC0 1.0。 [Tiles 066](https://ambientcg.com/a/Tiles066) · [Fabric 030](https://ambientcg.com/a/Fabric030) · [Wood 051](https://ambientcg.com/a/Wood051) · [Roofing Tiles 012A](https://ambientcg.com/a/RoofingTiles012A) · [Metal 064](https://ambientcg.com/a/Metal064) · [许可](https://docs.ambientcg.com/license/)。案例的结果图是图像模型对这些原图的真实输出。案例页的材质球是同一批贴图用 `scripts/render-case-spheres.mjs` 离线渲染的图片，原图和结果用同样的光照渲染，表面的起伏由贴图的明暗推导，只用于展示。更换案例图后运行 `node scripts/render-case-spheres.mjs public/cases 名称=贴图路径` 重新渲染。

工作流与服务文档。 [Comfy Tatami 官方模板](https://github.com/Comfy-Org/workflow_templates/blob/main/templates/image_tatami_i2mat.json) · [模型权重及许可](https://huggingface.co/Comfy-Org/Comfy-Tatami) · [Gemini 图像编辑](https://aistudio.google.com/docs/image-generation#gemini-image-editing)
