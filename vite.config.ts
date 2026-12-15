import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Keep recognition on the device. Only fetch these assets after choosing a photo.
const ocrAssets = new Map([
  ["ocr/worker.min.js", "tesseract.js/dist/worker.min.js"],
  ["ocr/tesseract-core-lstm.wasm.js", "tesseract.js-core/tesseract-core-lstm.wasm.js"],
  ["ocr/nld.traineddata.gz", "@tesseract.js-data/nld/4.0.0_best_int/nld.traineddata.gz"],
]);
const asset = (file: string) => readFileSync(path.resolve(__dirname, "node_modules", file));
const packageJson = JSON.parse(
  readFileSync(path.resolve(__dirname, "package.json"), "utf-8")
) as { version: string };

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    {
      name: "local-ticket-ocr",
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const file = ocrAssets.get(req.url?.slice(1) ?? "");
          if (!file) return next();
          res.setHeader("Content-Type", file.endsWith(".js") ? "application/javascript" : "application/octet-stream");
          res.end(asset(file));
        });
      },
      generateBundle() {
        for (const [fileName, file] of ocrAssets) {
          this.emitFile({ type: "asset", fileName, source: asset(file) });
        }
      },
    },
  ],
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "client", "src"),
      "@shared": path.resolve(__dirname, "shared"),
      "@assets": path.resolve(__dirname, "attached_assets"),
    },
  },
  root: path.resolve(__dirname, "client"),
  css: {
    postcss: path.resolve(__dirname, "postcss.config.js"),
  },
  build: {
    outDir: path.resolve(__dirname, "dist/public"),
    emptyOutDir: true,
  },
  esbuild: {
    drop: mode === "production" ? ["console", "debugger"] : [],
  },
  server: {
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
}));
