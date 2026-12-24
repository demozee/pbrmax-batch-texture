import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
import { maxPixels } from "./limits.mjs";

const template = JSON.parse(readFileSync(new URL("./workflows/tatami-api.json", import.meta.url)));
const saveNodes = { basecolor: "69", normal: "91", height: "82", roughness: "66", ao: "79" };
// Each loader in the workflow: the input that names its file and the ComfyUI models folder it reads from.
const modelFields = {
  UNETLoader: ["unet_name", "diffusion_models"], LoraLoaderModelOnly: ["lora_name", "loras"],
  VAELoader: ["vae_name", "vae"], ConditioningLoader: ["conditioning_name", "embeddings"],
};
// The file names a loader offers. Older ComfyUI lists them directly; newer builds wrap them as ["COMBO", { options }].
function modelChoices(node, field) {
  const spec = node?.input?.required?.[field];
  if (!Array.isArray(spec)) return null;
  return Array.isArray(spec[0]) ? spec[0] : spec[1]?.options;
}
// The part of the template that produces the given maps: their save nodes, everything those depend on, nothing else.
function workflowFor(maps) {
  const needed = new Set();
  const visit = id => {
    if (needed.has(id)) return;
    needed.add(id);
    for (const input of Object.values(template[id].inputs)) {
      if (Array.isArray(input) && template[input[0]]) visit(String(input[0]));
    }
  };
  maps.map(map => saveNodes[map]).forEach(visit);
  return Object.fromEntries([...needed].map(id => [id, structuredClone(template[id])]));
}

async function requestJson(url, label, options = {}) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000), ...options });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const message = result?.error?.message;
    throw new Error(`${label}（HTTP ${response.status}）${message ? `：${String(message).slice(0, 280)}` : ""}`);
  }
  return result;
}

// The address as the setup brief may repeat it: only a plain http(s) URL. One carrying credentials, a query or a
// fragment is reported as set but not shown, so a key hidden inside the URL never leaves the server.
function shownAddress(value) {
  const url = URL.parse(value);
  const hidden = { url: "", urlHidden: true };
  if (!url || !["http:", "https:"].includes(url.protocol)) return value ? hidden : { url: "", urlHidden: false };
  if (url.username || url.password || url.search || url.hash) return hidden;
  // The root and Google's versioned path are dropped, so the brief shows the address the user typed.
  const { origin, pathname } = url;
  return { url: origin + pathname.replace(/\/+(?:v1beta\/*)?$/, ""), urlHidden: false };
}

function magpieEditor(env) {
  const model = env.MAGPIE_MODEL?.trim() || "";
  const base = (env.MAGPIE_URL?.trim() || "http://127.0.0.1:3425").replace(/\/+$/, "");
  const apiUrl = base.endsWith("/v1") ? base : `${base}/v1`;
  const url = URL.parse(apiUrl);
  const local = url && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  const key = env.MAGPIE_API_KEY?.trim() || (local ? "magpie-pbrmax" : "");
  const configError = !url || !["http:", "https:"].includes(url.protocol) ||
      url.username || url.password || url.search || url.hash
    ? "请在 .env 填写有效的 MAGPIE_URL"
    : !model
      ? "请在 .env 填写 Magpie 模型列表中的完整 MAGPIE_MODEL"
      : !key ? "远程 Magpie 需要在 .env 配置 MAGPIE_API_KEY" : null;
  const headers = { Authorization: `Bearer ${key}` };
  return {
    name: "Magpie",
    model,
    configError,
    // What the brief for setting up .env may say: addresses and names, never the key.
    setup: { provider: "magpie", ...shownAddress(base), model, hasKey: Boolean(env.MAGPIE_API_KEY?.trim()), remote: !local },
    async check() {
      const catalog = await requestJson(`${apiUrl}/models?kind=image`, "无法读取 Magpie 图像模型列表", {
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
      });
      if (!Array.isArray(catalog.data) || !catalog.data.some(item => item.id === model)) {
        throw new Error(`Magpie 的图像模型列表里没有 ${model}，请检查供应商设置和网关权限`);
      }
    },
    async edit(input, instruction) {
      const form = new FormData();
      form.set("model", model);
      form.set("prompt", instruction);
      form.set("image", new Blob([input], { type: "image/png" }), "texture.png");
      form.set("size", env.MAGPIE_IMAGE_SIZE?.trim() || "2048x2048");
      form.set("response_format", "b64_json");
      form.set("n", "1");
      const result = await requestJson(`${apiUrl}/images/edits`, "Magpie 改图失败", {
        method: "POST",
        headers,
        body: form,
        redirect: "error",
        signal: AbortSignal.timeout(300_000),
      });
      const image = result.data?.[0];
      if (!image?.b64_json && image?.url) {
        throw new Error("Magpie 只返回了图片链接，请确认选用的模型能通过网关返回图片数据");
      }
      return image?.b64_json;
    },
  };
}

function geminiEditor(env) {
  const url = (env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com")
    .replace(/\/+$/, "").replace(/\/v1beta$/, "");
  const model = env.GEMINI_MODEL || "gemini-nano-banana-3";
  const generateContent = env.GEMINI_API_PROTOCOL === "generate-content";
  return {
    name: "Nano Banana",
    model,
    configError: env.GEMINI_API_KEY?.trim() ? null : "请在 .env 配置 GEMINI_API_KEY",
    // An unset base URL means Google's own endpoint, so only a configured one is worth repeating.
    setup: {
      provider: "gemini",
      // An unset base URL means Google's own endpoint; a configured one is what the brief has to repeat.
      ...(env.GEMINI_BASE_URL?.trim() ? shownAddress(url) : { url: "", urlHidden: false }),
      gateway: generateContent,
      model,
      hasKey: Boolean(env.GEMINI_API_KEY?.trim()),
    },
    async edit(input, instruction) {
      const image = input.toString("base64");
      if (generateContent) {
        const result = await requestJson(`${url}/v1beta/models/${encodeURIComponent(model)}:generateContent`, "Nano Banana 改图失败", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${env.GEMINI_API_KEY.trim()}`,
          },
          redirect: "error",
          signal: AbortSignal.timeout(300_000),
          body: JSON.stringify({
            contents: [{ role: "user", parts: [
              { text: instruction },
              { inlineData: { mimeType: "image/png", data: image } },
            ] }],
            generationConfig: {
              responseModalities: ["TEXT", "IMAGE"],
              imageConfig: { aspectRatio: "1:1", imageSize: "2K" },
            },
          }),
        });
        return result.candidates?.flatMap(candidate => candidate.content?.parts ?? [])
          .map(part => part.inlineData ?? part.inline_data)
          .find(data => data?.data)?.data;
      }
      const result = await requestJson(`${url}/v1beta/interactions`, "Nano Banana 改图失败", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": env.GEMINI_API_KEY,
          "Api-Revision": "2026-05-20",
        },
        // The key must not follow a redirect to another host.
        redirect: "error",
        signal: AbortSignal.timeout(300_000),
        body: JSON.stringify({
          model,
          input: [
            { type: "text", text: instruction },
            { type: "image", mime_type: "image/png", data: image },
          ],
          response_format: { type: "image", aspect_ratio: "1:1", image_size: "2K" },
        }),
      });
      return result.steps?.filter(step => step.type === "model_output")
        .flatMap(step => step.content ?? []).find(part => part.type === "image" && part.data)?.data;
    },
  };
}

export function createProviders(env) {
  const comfyUrl = (env.COMFY_URL || "http://127.0.0.1:8188").replace(/\/$/, "");
  const editor = env.PBR_IMAGE_PROVIDER === "magpie" ? magpieEditor(env) : geminiEditor(env);
  const timeoutMs = Number(env.COMFY_TIMEOUT_MS) || 30 * 60_000;
  const comfy = (path, options) => requestJson(`${comfyUrl}${path}`, "ComfyUI 请求失败", options);
  const workflowNodes = [...new Set(Object.values(template).map(node => node.class_type))];
  const workflowModels = Object.values(template).flatMap(node => {
    const [field, folder] = modelFields[node.class_type] ?? [];
    return field ? [{ loader: node.class_type, folder, name: node.inputs[field] }] : [];
  });

  // What ComfyUI is still missing for the Tatami workflow, so the workbench can say what to install.
  async function inspectComfy() {
    let classes;
    try {
      classes = await comfy("/object_info", { signal: AbortSignal.timeout(8_000) });
    } catch {
      return { state: "unreachable", message: "无法连接 ComfyUI，请检查 COMFY_URL 和服务状态", missingNodes: [], missingModels: [] };
    }
    const missingNodes = workflowNodes.filter(name => !Object.hasOwn(classes, name));
    const missingModels = workflowModels.filter(({ loader, name }) => {
      const [field] = modelFields[loader];
      // A loader that is missing is already listed under nodes; one that is there has to list its file.
      if (!classes[loader]) return false;
      const choices = modelChoices(classes[loader], field);
      return !Array.isArray(choices) || !choices.includes(name);
    }).map(({ name }) => name);
    const parts = [
      missingNodes.length ? `ComfyUI 缺少节点：${missingNodes.join("、")}` : "",
      missingModels.length ? `ComfyUI 缺少权重：${missingModels.slice(0, 3).join("、")}${missingModels.length > 3 ? " 等" : ""}` : "",
    ].filter(Boolean);
    return { state: parts.length ? "incomplete" : "ok", message: parts.join("；") || null, missingNodes, missingModels };
  }

  return {
    imageEditor: editor.name,
    model: editor.model,
    imageConfigError: editor.configError,
    imageSetup: editor.setup,
    comfyUrl,
    requirements: { nodes: workflowNodes, models: workflowModels },
    inspectComfy,
    async check({ includeMaps = true } = {}) {
      if (editor.configError) throw new Error(editor.configError);
      await editor.check?.().catch(error => {
        if (["TimeoutError", "TypeError"].includes(error.name)) {
          throw new Error("无法连接 Magpie，请检查 MAGPIE_URL 和网关状态");
        }
        throw error;
      });
      if (!includeMaps) return;
      const problem = (await inspectComfy()).message;
      if (problem) throw new Error(problem);
    },

    async edit(source, prompt) {
      const input = await sharp(source, { limitInputPixels: maxPixels })
        .rotate().resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
        .removeAlpha().png().toBuffer();
      const instruction = [
        "Edit this source material texture according to the request below.",
        "Output one square, flat, evenly lit, orthographic PBR texture tile with seamless left/right and top/bottom edges.",
        "Preserve feature placement and pattern scale wherever the requested change allows. No render, border, text, shadows, or perspective.",
        `Requested edit: ${prompt}`,
      ].join("\n");
      let output;
      try {
        output = await editor.edit(input, instruction);
      } catch (error) {
        if (["TimeoutError", "TypeError"].includes(error.name)) {
          throw new Error(`${editor.name} 请求超时或连接中断`);
        }
        throw error;
      }
      if (!output) throw new Error(`${editor.name} 没有返回可用图片`);
      return sharp(Buffer.from(output, "base64"), { limitInputPixels: 25_000_000 })
        .removeAlpha().png().toBuffer();
    },

    // maps names the channels to produce; the rest of the template is left out of the job.
    async submit(image, id, maps = Object.keys(saveNodes)) {
      const upload = new FormData();
      upload.set("image", new Blob([image], { type: "image/png" }), `${id}.png`);
      const uploaded = await comfy("/upload/image", { method: "POST", body: upload });
      if (!uploaded.name || (uploaded.type && uploaded.type !== "input")) {
        throw new Error("ComfyUI 未返回有效的输入文件");
      }
      const workflow = workflowFor(maps);
      workflow["99"].inputs.image = uploaded.subfolder
        ? `${uploaded.subfolder}/${uploaded.name}`
        : uploaded.name;
      for (const map of maps) {
        workflow[saveNodes[map]].inputs.filename_prefix = `pbrmax/${id}/${map}`;
      }
      const reply = await comfy("/prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: workflow }),
      });
      if (!reply.prompt_id) throw new Error("ComfyUI 没有返回任务编号");
      return reply.prompt_id;
    },

    async outputs(promptId, maps = Object.keys(saveNodes)) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const history = await comfy(`/history/${encodeURIComponent(promptId)}`);
        const record = history[promptId];
        if (!record) {
          // A job ComfyUI no longer holds — it was restarted, or its lists were cleared — would otherwise be waited
          // for until the deadline on every retry. Saying so ends the task, and the retry submits a new job.
          const queue = await comfy("/queue");
          const held = [...(queue.queue_running ?? []), ...(queue.queue_pending ?? [])].some(entry => entry?.[1] === promptId);
          if (!held) {
            const error = new Error("ComfyUI 里已经没有这个任务（服务可能重启过）。重试会重新提交");
            error.terminal = true;
            throw error;
          }
          await delay(1500);
          continue;
        }
        if (record.status?.status_str === "error") {
          const detail = record.status.messages?.find(([kind]) => kind === "execution_error")?.[1];
          const error = new Error(`Tatami 执行失败${detail?.exception_message ? `：${String(detail.exception_message).slice(0, 250)}` : ""}`);
          error.terminal = true;
          throw error;
        }
        const files = {};
        for (const map of maps) {
          const image = record.outputs?.[saveNodes[map]]?.images?.[0];
          if (!image?.filename) {
            const error = new Error(`Tatami 未返回 ${map} 贴图`);
            error.terminal = true;
            throw error;
          }
          const query = new URLSearchParams({
            filename: image.filename,
            subfolder: image.subfolder ?? "",
            type: image.type ?? "output",
          });
          const response = await fetch(`${comfyUrl}/view?${query}`, { signal: AbortSignal.timeout(60_000) });
          if (!response.ok) throw new Error(`读取 ${map} 失败（HTTP ${response.status}）`);
          const data = Buffer.from(await response.arrayBuffer());
          const isPng = data.length > 29 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
          if (!isPng || (map === "height" && data[24] !== 16)) {
            throw new Error(`Tatami 的 ${map} 输出格式与模板不符`);
          }
          files[map] = data;
        }
        return files;
      }
      throw new Error("Tatami 等待超时。重试会继续查询已有的 ComfyUI 任务");
    },
  };
}
