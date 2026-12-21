import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { createBatchApi } from "./server/api.mjs";

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ""), ...process.env };
  // `pnpm run dev:demo` runs `vite --mode demo`: a script cannot set a variable in front of a command on every shell (cmd on Windows).
  if (mode === "demo") env.PBR_MODE = "demo";

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "pbrmax-batch-api",
        configureServer(server) {
          server.middlewares.use(createBatchApi(env));
        },
        configurePreviewServer(server) {
          server.middlewares.use(createBatchApi(env));
        },
      },
    ],
    server: { host: "127.0.0.1", port: 4174, strictPort: true },
    preview: { host: "127.0.0.1" },
    define: { __DESKTOP_MODE__: false },
  };
});
