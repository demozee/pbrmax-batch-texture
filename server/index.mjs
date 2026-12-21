import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { createBatchApi } from "./api.mjs";

// `pnpm run start:demo` passes --demo for the same reason as dev:demo in vite.config.ts.
if (process.argv.includes("--demo")) process.env.PBR_MODE = "demo";
const api = createBatchApi();
const root = resolve("dist");
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg",
  ".webp": "image/webp", ".svg": "image/svg+xml",
};
const port = Number(process.env.PBR_PORT || 4174);
// A page on another site can give this address a name of its own and so pass as same-origin. Only the two names
// the workbench is opened by are served.
const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

function staticFiles(req, res) {
  try {
    if (req.method !== "GET") throw new Error("unsupported method");
    const name = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const file = resolve(root, `.${name === "/" ? "/index.html" : name}`);
    if (!file.startsWith(root + sep) || !statSync(file).isFile()) throw new Error("not found");
    res.writeHead(200, { "Content-Type": mime[extname(file)] || "application/octet-stream" });
    const stream = createReadStream(file);
    stream.on("error", error => res.destroy(error));
    res.on("close", () => stream.destroy());
    stream.pipe(res);
  } catch {
    res.writeHead(404).end("Not found. Run the build before starting the server.");
  }
}

createServer((req, res) => {
  if (!hosts.has(String(req.headers.host ?? "").toLowerCase())) { res.writeHead(403).end("Forbidden"); return; }
  return api(req, res, () => staticFiles(req, res));
})
  .listen(port, "127.0.0.1", () => console.log(`PBRMAX  http://127.0.0.1:${port}`));
