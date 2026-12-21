#!/usr/bin/env python3
"""为 PBRMAX 批量贴图工作台安装 ComfyUI 和 Comfy Tatami 的权重。

    python scripts/install_comfy_tatami.py                  全新安装到 <用户目录>/comfy-tatami
    python scripts/install_comfy_tatami.py D:\\ai            装到指定目录
    python scripts/install_comfy_tatami.py --weights-only   已有 ComfyUI，只下载权重
    python scripts/install_comfy_tatami.py --check          ComfyUI 运行中，检查节点和权重是否齐全
    python scripts/install_comfy_tatami.py --dry-run        只打印将要做的事，不改动任何东西

脚本本身需要 Python 3.8 以上。ComfyUI 需要 3.12–3.14，脚本会自己找，找不到会说明怎么装，也可以用 --python 指定。
权重约 30 GB，依次走 huggingface.co、hf-mirror.com 和魔搭（modelscope.cn），也可以用 --source 指定别的镜像。
中途断开后直接重跑，没下完的文件会从断点接着下。
"""
import argparse
import http.client
import json
import os
import platform
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

REPO = "Comfy-Org/Comfy-Tatami"


def hugging_face(base):
    """A Hugging Face site or a mirror of one: where a file and the file listing live."""
    return {"host": base.split("//")[-1], "file": f"{base}/{{repo}}/resolve/main/{{name}}",
            "tree": f"{base}/api/models/{{repo}}/tree/main?recursive=true"}


# The same weights are on three sites. They are tried in this order and the one that works is kept.
SOURCES = [
    hugging_face("https://huggingface.co"),
    hugging_face("https://hf-mirror.com"),
    {"host": "modelscope.cn", "file": "https://modelscope.cn/models/{repo}/resolve/master/{name}",
     "tree": "https://modelscope.cn/api/v1/models/{repo}/repo/files?Recursive=true"},
]
COMFY_ZIP = "https://github.com/comfyanonymous/ComfyUI/archive/refs/heads/master.zip"
DEFAULT_URL = "http://127.0.0.1:8188"
USER_AGENT = "pbrmax-comfy-tatami-installer"
FOLDERS = ("diffusion_models", "embeddings", "loras", "vae")
# 权重解压后大约 30 GB；全新安装还要放 ComfyUI、PyTorch 和虚拟环境。
ROOM_FOR_TOOLS = 10_000_000_000
ROOM_FOR_DOWNLOAD = 2_000_000_000
MAIN_MODEL = "diffusion_models/qwen_image_edit_2509_int8_convrot.safetensors"
# Hugging Face 上每个文件的大小（字节，2026-12 查到）。文件清单接口连不上时用它核对。
SIZES = {
    MAIN_MODEL: 20_499_083_752,
    "embeddings/marigold_v2_albedo_conditioning.safetensors": 2_573_432,
    "embeddings/marigold_v2_depth_conditioning.safetensors": 2_422_904,
    "embeddings/marigold_v2_normals_conditioning.safetensors": 2_537_592,
    "loras/comfy_tatami_ao.safetensors": 1_703_764_632,
    "loras/comfy_tatami_basecolor.safetensors": 1_703_764_632,
    "loras/comfy_tatami_height.safetensors": 1_703_764_632,
    "loras/comfy_tatami_normal.safetensors": 1_703_764_632,
    "loras/comfy_tatami_roughness.safetensors": 1_703_764_632,
    "vae/marigold_v2_albedo_vae.safetensors": 253_806_278,
    "vae/marigold_v2_depth_log_stage2_vae.safetensors": 253_806_278,
    "vae/marigold_v2_normals_vae.safetensors": 253_806_278,
}
# 工作流里读取权重文件的节点：输入名，以及它在 ComfyUI 的 models 下读取的目录。
LOADERS = {
    "ConditioningLoader": ("conditioning_name", "embeddings"),
    "LoraLoaderModelOnly": ("lora_name", "loras"),
    "UNETLoader": ("unet_name", "diffusion_models"),
    "VAELoader": ("vae_name", "vae"),
}
# 工作流文件不在脚本旁边时，按它当时的节点和文件清单检查。
FALLBACK_NODES = ["BasicGuider", "ConditioningLoader", "DisableNoise", "KSamplerSelect", "LoadImage",
                  "LoraLoaderModelOnly", "ManualSigmas", "MarigoldV2PostProcess", "ModelSamplingAuraFlow",
                  "SamplerCustomAdvanced", "SaveImageAdvanced", "SeamlessTiling", "SeamlessTilingVAE",
                  "UNETLoader", "VAEDecode", "VAEEncode", "VAELoader"]
FALLBACK_WEIGHTS = sorted(SIZES)
WORKFLOW = Path(__file__).resolve().parent.parent / "server" / "workflows" / "tatami-api.json"


def say(*parts):
    print(*parts, flush=True)


def amount(size):
    return f"{size / 1e9:.1f} GB" if size >= 1e9 else f"{size / 1e6:.0f} MB"


def fail(message, code=2):
    say(f"\n停在这里：{message}")
    sys.exit(code)


def captured(command):
    try:
        return subprocess.check_output([str(part) for part in command], stderr=subprocess.DEVNULL,
                                       text=True, timeout=40).strip()
    except (OSError, subprocess.SubprocessError):
        return None


def run(title, command, dry, env=None, fatal=True, hint=""):
    shown = ["<python 3.12–3.14>" if part is None else str(part) for part in command]
    say(f"\n$ {subprocess.list2cmdline(shown)}")
    if dry:
        return 0
    code = subprocess.call([str(part) for part in command], env=env)
    if code and fatal:
        fail(f"{title}失败（退出码 {code}）。{hint or '解决后直接重跑，已经完成的步骤会跳过。'}")
    return code


class FollowRedirects(urllib.request.HTTPRedirectHandler):
    """Older Pythons do not follow 308, and hf-mirror.com answers with it."""
    http_error_308 = urllib.request.HTTPRedirectHandler.http_error_302

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return urllib.request.Request(newurl, headers=req.headers, origin_req_host=req.origin_req_host,
                                      unverifiable=True)


# Proxies from the environment are honoured; --check turns them off because ComfyUI is on this machine or the LAN.
def opener(no_proxy=False):
    handlers = [FollowRedirects()]
    if no_proxy:
        handlers.insert(0, urllib.request.ProxyHandler({}))
    return urllib.request.build_opener(*handlers)


def read_json(url, timeout=30):
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with opener().open(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


def listed_sizes(listing):
    """Path → size from either site's listing: Hugging Face returns a list, ModelScope wraps one in Data.Files."""
    entries = listing if isinstance(listing, list) else (listing.get("Data") or {}).get("Files") or []
    return {item.get("path", item.get("Path")): item.get("size", item.get("Size"))
            for item in entries if isinstance(item, dict)}


def remote_sizes(sources, names):
    """File sizes as the sites report them now, so a changed upstream file is not mistaken for a broken download."""
    for source in sources:
        try:
            listed = listed_sizes(read_json(source["tree"].format(repo=REPO), timeout=15))
            sizes = {path: size for path, size in listed.items() if path in names and size}
            if sizes:
                return sizes
        except (OSError, ValueError, AttributeError, TypeError):
            continue
    return {}


def version_of(command):
    out = captured(command + ["-c", "import sys; print('%d.%d.%d' % sys.version_info[:3])"])
    if not out:
        return None
    try:
        return tuple(int(part) for part in out.split(".")[:3])
    except ValueError:
        return None


def python_hint():
    if os.name == "nt":
        return ("没有找到 Python 3.12–3.14，这是 ComfyUI 的要求。到 https://www.python.org/downloads/ 安装 3.12 或 3.13，"
                "安装时勾选 Add python.exe to PATH；或者在 PowerShell 里运行 winget install Python.Python.3.12。装好后重跑。")
    if sys.platform == "darwin":
        return ("没有找到 Python 3.12–3.14，这是 ComfyUI 的要求。可以运行 brew install python@3.12，"
                "或者到 https://www.python.org/downloads/ 安装，然后重跑。")
    return ("没有找到 Python 3.12–3.14，这是 ComfyUI 的要求。Ubuntu 24.04 可以运行 sudo apt install python3.12 python3.12-venv；"
            "其他发行版请安装 3.12 或 3.13 以及对应的 venv 包，然后重跑。")


def find_python(explicit, dry):
    """The interpreter that will host ComfyUI: [command, version], or [None, None] when there is none."""
    if explicit:
        version = version_of([explicit])
        if not version:
            fail(f"--python {explicit} 不是一个能运行的 Python。")
        return [explicit], version
    stems = (["py -3.14", "py -3.13", "py -3.12"] if os.name == "nt" else []) + [
        "python3.14", "python3.13", "python3.12", "python3", "python"]
    newer = None
    for command in [[sys.executable]] + [stem.split() for stem in stems]:
        version = version_of(command)
        if not version:
            continue
        if (3, 12) <= version < (3, 15):
            return command, version
        if version >= (3, 15) and newer is None:
            newer = (command, version)
    if newer:
        say(f"注意：只找到 Python {newer[1][0]}.{newer[1][1]}，ComfyUI 文档说 3.15 可用，但个别依赖可能有问题。")
        return newer
    if not dry:
        fail(python_hint())
    say(f"注意：{python_hint()}")
    return None, None


def report_gpu():
    out = captured(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"])
    if out:
        for line in out.splitlines():
            name, _, memory = line.partition(",")
            say(f"显卡：{name.strip()}，显存 {memory.strip()}")
        say(f"Tatami 的主模型有 {amount(SIZES[MAIN_MODEL])}。显存放不下时 ComfyUI 会借用内存，速度会变慢。")
    elif sys.platform == "darwin" and platform.machine() == "arm64":
        say("显卡：Apple 芯片。ComfyUI 能装，但 Tatami 在 32 GB 统一内存的 Mac 上很可能跑不动，这一点没有验证过。")
    else:
        say("没有检测到 NVIDIA 显卡（找不到 nvidia-smi）。ComfyUI 可以安装，但生成会很慢或无法运行。")


def check_disk(target, needed, dry):
    free = shutil.disk_usage(str(target)).free
    say(f"可用磁盘空间：{amount(free)}（需要约 {amount(needed)}）")
    if free < needed:
        message = f"磁盘空间不够：{target} 只剩 {amount(free)}，需要约 {amount(needed)}。换一个目录，或先清理空间。"
        if dry:
            say(f"注意：{message}")
        else:
            fail(message)


class LineDown(OSError):
    """Not one byte came down this line; the next one is tried instead of waiting on it."""


def pick_line(sources, name):
    """The first line that answers for this file, so a blocked site costs one short wait and not minutes."""
    headers = {"User-Agent": USER_AGENT, "Range": "bytes=0-0"}
    for index, source in enumerate(sources):
        try:
            with opener().open(urllib.request.Request(source["file"].format(repo=REPO, name=name), headers=headers), timeout=15):
                return index
        except (OSError, http.client.HTTPException):
            continue
    return 0


def fetch_file(url, target, expected, attempts=8):
    """One file to target, resuming from a leftover .part; progress is redrawn on one line."""
    part = target.with_name(target.name + ".part")
    silent = 0
    for attempt in range(1, attempts + 1):
        have = part.stat().st_size if part.is_file() else 0
        if expected and have > expected:
            part.unlink()
            have = 0
        headers = {"User-Agent": USER_AGENT}
        if have:
            headers["Range"] = f"bytes={have}-"
        got = have
        try:
            with opener().open(urllib.request.Request(url, headers=headers), timeout=60) as response:
                status = getattr(response, "status", None) or response.code
                resuming = bool(have) and status == 206
                # The server's own idea of the whole file, or 0 when it does not say.
                length = int(response.headers.get("Content-Length") or 0)
                remote = have + length if resuming else length
                total = expected or remote
                started, shown, got = time.time(), time.time(), have
                with open(part, "ab" if resuming else "wb") as output:
                    while True:
                        chunk = response.read(1 << 20)
                        if not chunk:
                            break
                        output.write(chunk)
                        got += len(chunk)
                        if time.time() - shown > 1:
                            shown = time.time()
                            progress(target.name, got, total, (got - have) / (shown - started))
                progress(target.name, got, total, (got - have) / max(time.time() - started, 0.001), last=True)
            size = part.stat().st_size
            # Complete is what the server says, not the recorded size: an upstream change is not a broken download.
            if remote and size != remote:
                raise OSError(f"连接提前结束，只收到 {amount(size)} / {amount(remote)}")
            if expected and size != expected:
                say(f"  注意：{target.name} 实际大小是 {amount(size)}，与事先记录的 {amount(expected)} 不同，以下载到的文件为准。")
            part.replace(target)
            return
        except (OSError, http.client.HTTPException) as error:
            # 416: nothing is left to fetch, so what is on disk is the whole file.
            if isinstance(error, urllib.error.HTTPError) and error.code == 416 and have:
                part.replace(target)
                return
            if attempt == attempts:
                raise
            if got == have:
                # Nothing arrived at all: this line is unusable, so stop waiting on it and let the caller try the next.
                silent += 1
                if silent >= 3 or (isinstance(error, urllib.error.HTTPError) and error.code == 404):
                    raise LineDown(str(error)) from None
                time.sleep(3)
                continue
            wait = min(30, 5 * attempt)
            say(f"\n  中断（{error}），{wait} 秒后从已下载的地方继续")
            time.sleep(wait)


def progress(name, done, total, rate, last=False):
    text = f"  {name[:48]:<48} {amount(done):>9}" + (f" / {amount(total)}" if total else "") + f"   {rate / 1e6:5.1f} MB/s"
    print(text + ("\n" if last else "\r"), end="", flush=True)


def fetch_weights(models_dir, names, sizes, sources, dry):
    total = sum(sizes.get(name, 0) for name in names)
    say(f"\n下载权重 {len(names)} 个文件，共 {amount(total)}，来自 {REPO}。"
        + ("视网速可能要几十分钟到几小时，中断后重跑会接着下载。" if total >= 1e9 else "应该很快。"))
    if dry:
        for name in names:
            say(f"  {amount(sizes.get(name, 0)):>9}  {name}")
        say("  依次尝试：" + "，".join(source["host"] for source in sources))
        return
    models_dir.mkdir(parents=True, exist_ok=True)
    working = pick_line(sources, names[0]) if names else 0
    say(f"使用线路：{sources[working]['host']}，不通时自动换线。")
    for name in names:
        target = models_dir / name
        if target.is_file() and (not sizes.get(name) or target.stat().st_size == sizes[name]):
            say(f"  已有，跳过：{name}")
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        order = sources[working:] + sources[:working]
        for index, source in enumerate(order):
            try:
                fetch_file(source["file"].format(repo=REPO, name=name), target, sizes.get(name, 0))
                working = (working + index) % len(sources)
                break
            except (OSError, http.client.HTTPException) as error:
                say(f"\n  {source['host']} 没有下完：{error}")
        else:
            fail(f"「{name}」没有下载成功，这几条线路都不通。检查网络后重跑，已下载的部分会保留；"
                 f"有别的镜像可以用 --source 地址 指定。")
    say(f"\n权重已放到 {models_dir}")


def workflow():
    """Node classes and weight files the workbench's workflow uses."""
    try:
        nodes = json.loads(WORKFLOW.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return FALLBACK_NODES, FALLBACK_WEIGHTS
    classes = sorted({node["class_type"] for node in nodes.values()})
    weights = []
    for node in nodes.values():
        loader = LOADERS.get(node["class_type"])
        if loader:
            weights.append(f"{loader[1]}/{node['inputs'][loader[0]]}")
    return classes, sorted(weights)


def download_file(url, target):
    """A small file that is simply fetched again when it fails, unlike the weights."""
    done = 0
    with opener().open(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=60) as response, \
            open(target, "wb") as output:
        total = int(response.headers.get("Content-Length") or 0)
        while True:
            chunk = response.read(1 << 20)
            if not chunk:
                break
            output.write(chunk)
            done += len(chunk)
    say(f"  已下载 {amount(done)}" + (f" / {amount(total)}" if total else ""))


def fetch_comfyui(comfy_dir, dry):
    if (comfy_dir / "main.py").is_file():
        say(f"ComfyUI 已经在 {comfy_dir}，跳过安装。")
        return
    # GitHub 不通时，可以手动下载后放到这里。
    manual = comfy_dir.parent / "comfyui.zip"
    archive = manual if manual.is_file() else None
    if archive is None:
        say(f"\n下载 ComfyUI 源码：{COMFY_ZIP}")
        if not dry:
            archive = comfy_dir.parent / "comfyui-download.zip"
            try:
                download_file(COMFY_ZIP, archive)
            except OSError as error:
                archive.unlink(missing_ok=True)
                fail(f"下载 ComfyUI 失败（{error}）。可以设置代理环境变量（HTTPS_PROXY）后重跑，"
                     f"或者用浏览器下载 {COMFY_ZIP}，改名为 comfyui.zip 放到 {comfy_dir.parent} 再重跑。")
    if dry:
        say(f"  解压到 {comfy_dir}")
        return
    with zipfile.ZipFile(str(archive)) as bundle:
        for name in bundle.namelist():
            if name.startswith(("/", "\\")) or ".." in Path(name).parts:
                fail("压缩包里有可疑的路径，已停止解压。")
        bundle.extractall(str(comfy_dir.parent))
    (comfy_dir.parent / "ComfyUI-master").replace(comfy_dir)
    if archive.name == "comfyui-download.zip":
        archive.unlink()
    say(f"ComfyUI 已解压到 {comfy_dir}")


def venv_python(venv_dir):
    return venv_dir / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def verify_weights(models_dir, weights, sizes):
    say("\n核对文件：")
    good = True
    for name in weights:
        path = models_dir / name
        size = path.stat().st_size if path.is_file() else None
        expected = sizes.get(name)
        if size is None:
            state, good = "缺失", False
        elif expected and size != expected:
            state, good = "大小不符", False
        else:
            state = "正常"
        say(f"  {state}  {amount(expected or size or 0):>9}  {name}")
    if not good:
        say("  （缺失或大小不符：重跑一次会补齐或接着下；如果上游更新了文件，以工作台的检测结果为准。）")
    return good


def choices_of(node, field):
    """The file names a loader offers; newer ComfyUI wraps them as ["COMBO", {"options": [...]}]."""
    spec = node["input"]["required"][field]
    if not isinstance(spec, list) or not spec:
        return None
    if isinstance(spec[0], list):
        return spec[0]
    options = spec[1].get("options") if len(spec) > 1 and isinstance(spec[1], dict) else None
    return options if isinstance(options, list) else None


def check(url, classes_needed, weights):
    """Same test as the workbench: every node of the workflow exists, and every loader lists its file."""
    try:
        with opener(no_proxy=True).open(url.rstrip("/") + "/object_info", timeout=20) as response:
            classes = json.loads(response.read().decode("utf-8"))
    except (OSError, ValueError) as error:
        fail(f"连不上 ComfyUI（{url}）：{error}。先确认它已经启动。")
    missing = [name for name in classes_needed if name not in classes]
    lost = []
    for name in weights:
        folder, _, filename = name.partition("/")
        for loader, (field, home) in LOADERS.items():
            # A missing node is reported above; a loader that is there has to list its file.
            if home != folder or loader not in classes:
                continue
            try:
                choices = choices_of(classes[loader], field)
            except (KeyError, TypeError, IndexError):
                choices = None
            if choices is None or filename not in choices:
                lost.append(name)
    say(f"ComfyUI：{url}")
    say(f"  节点：{len(classes_needed) - len(missing)}/{len(classes_needed)} 齐全" + (f"，缺少 {', '.join(missing)}" if missing else ""))
    say(f"  权重：{len(weights) - len(lost)}/{len(weights)} 齐全" + (f"，缺少 {', '.join(lost)}" if lost else ""))
    if missing:
        say("  缺少节点通常说明 ComfyUI 版本太旧，把它升级到最新版。")
    if lost:
        say("  缺少的权重可以运行本脚本（不带 --check）补齐。")
    if not missing and not lost:
        say("可以回到工作台，输出方式选「整套 PBR」。")
    return not missing and not lost


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description="安装 ComfyUI 和 Comfy Tatami 的权重，供 PBRMAX 批量贴图工作台使用。")
    parser.add_argument("install_dir", nargs="?", default=str(Path.home() / "comfy-tatami"),
                        help="安装目录，默认 <用户目录>/comfy-tatami")
    parser.add_argument("--python", help="用来运行 ComfyUI 的 Python，3.12–3.14")
    parser.add_argument("--weights-only", action="store_true", help="ComfyUI 已经装好，只下载权重")
    parser.add_argument("--models-dir", help="权重放在哪里，默认 <安装目录>/ComfyUI/models")
    parser.add_argument("--only", action="append", metavar="目录",
                        help="只下载某个目录的权重，可重复，例如 --only loras")
    parser.add_argument("--source", action="append", metavar="地址",
                        help="增加一条下载线路（Hugging Face 镜像的根地址），排在默认线路之前")
    parser.add_argument("--torch-index", help="安装 PyTorch 时使用的 wheel 源地址")
    parser.add_argument("--check", nargs="?", const=DEFAULT_URL, metavar="地址",
                        help="ComfyUI 运行中：检查它有没有工作台需要的节点和权重")
    parser.add_argument("--dry-run", action="store_true", help="只打印将要做的事，不改动任何东西")
    args = parser.parse_args()

    classes, weights = workflow()
    if args.check is not None:
        sys.exit(0 if check(args.check, classes, weights) else 1)

    install_dir = Path(args.install_dir).expanduser().resolve()
    comfy_dir = install_dir / "ComfyUI"
    models_dir = Path(args.models_dir).expanduser().resolve() if args.models_dir else comfy_dir / "models"
    wanted = {folder.rstrip("/*") for folder in args.only} if args.only else set(FOLDERS)
    selected = [name for name in weights if name.split("/")[0] in wanted]
    sources = [hugging_face(base.rstrip("/")) for base in (args.source or [])] + SOURCES

    say(f"安装目录：{install_dir}" if not args.weights_only else f"权重目录：{models_dir}")
    say("模式：只打印，不做改动" if args.dry_run else ("模式：只下载权重" if args.weights_only else "模式：全新安装"))
    report_gpu()
    if not args.dry_run:
        install_dir.mkdir(parents=True, exist_ok=True)
    sizes = dict(SIZES)
    if not args.dry_run:
        remote = remote_sizes(sources, set(selected))
        if remote:
            sizes.update(remote)
            say(f"文件大小按下载站点当前返回的清单核对（{len(remote)} 个文件）。")
        else:
            say("文件清单接口不通，按脚本内置的大小核对。")
    check_disk(install_dir if not args.dry_run else install_dir.parent,
               sum(sizes.get(name, 0) for name in selected)
               + (ROOM_FOR_DOWNLOAD if args.weights_only else ROOM_FOR_TOOLS), args.dry_run)

    pip_hint = "pip 下载慢或失败时，可以先设置镜像再重跑，例如 PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple"
    if not args.weights_only:
        python, version = find_python(args.python, args.dry_run)
        if version:
            say(f"用于 ComfyUI 的 Python：{' '.join(python)}（{version[0]}.{version[1]}.{version[2]}）")
        # Without an interpreter a real run has already stopped; the print-out shows where it would be used.
        python = python or [None]
        fetch_comfyui(comfy_dir, args.dry_run)
        hub_python = venv_python(comfy_dir / ".venv")
        if not hub_python.is_file():
            run("创建虚拟环境", python + ["-m", "venv", comfy_dir / ".venv"], args.dry_run,
                hint="Ubuntu / Debian 上需要先安装 python3-venv 包。")
            run("升级 pip", [hub_python, "-m", "pip", "install", "--upgrade", "pip"], args.dry_run, fatal=False, hint=pip_hint)
            torch = [hub_python, "-m", "pip", "install", "torch", "torchvision", "torchaudio"]
            run("安装 PyTorch", torch + (["--index-url", args.torch_index] if args.torch_index else []), args.dry_run, hint=pip_hint)
            run("安装 ComfyUI 依赖", [hub_python, "-m", "pip", "install", "-r", comfy_dir / "requirements.txt"], args.dry_run, hint=pip_hint)
        if not args.dry_run:
            run("检查 PyTorch", [hub_python, "-c",
                                 "import torch; print('PyTorch', torch.__version__, '| CUDA', torch.version.cuda, "
                                 "'| GPU 可用', torch.cuda.is_available())"], False)

    fetch_weights(models_dir, selected, sizes, sources, args.dry_run)
    if args.dry_run:
        say("\n以上是将要做的事。")
        return
    if not verify_weights(models_dir, selected, sizes):
        sys.exit(1)
    if args.weights_only:
        say("\n完成。")
        return
    say("\n安装完成。")
    say("\n1. 启动 ComfyUI，保持这个窗口开着：")
    say(f"     {hub_python} {comfy_dir / 'main.py'} --port 8188")
    say("   要让局域网里别的电脑也能连，在后面加上 --listen 0.0.0.0")
    say("\n2. 另开一个终端，确认 ComfyUI 齐全：")
    say(f"     python {Path(__file__).resolve()} --check")
    say("\n3. 启动工作台（pnpm run dev），在生成页把输出方式选为「整套 PBR」。")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        say("\n已中断。直接重跑即可，已经下好的部分会接着下载。")
        sys.exit(130)
    except BrokenPipeError:
        # Output was piped into head or less and the reader left; not an installation problem.
        os.dup2(os.open(os.devnull, os.O_WRONLY), sys.stdout.fileno())
        sys.exit(0)
