import { defineConfig } from "vitest/config";
import { sveltekit } from "@sveltejs/kit/vite";
import process from "node:process";
import { readFileSync } from "node:fs";
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [sveltekit()],

  test: { include: ["src/**/*.test.ts", "scripts/**/*.test.ts"] },

  define: { __APP_VERSION__: JSON.stringify(pkg.version) },

  // The PDFium worker is only loaded when the first PDF opens, so Vite would find its
  // dependency then, re-bundle it and reload the whole window mid-open. Prebundle it up front.
  optimizeDeps: { include: ["@embedpdf/pdfium"] },

  // The PDFium worker uses ES imports.
  worker: { format: /** @type {"es"} */ ("es") },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || "127.0.0.1",
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
