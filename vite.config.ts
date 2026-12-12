import path from "node:path";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [svelte(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },
  define: { __GIT_SHA__: JSON.stringify(process.env.GITHUB_SHA?.slice(0, 7) || "dev") },
  // The full, lazy hls.js module includes alternate audio and subtitle support.
  build: { target: "es2022", chunkSizeWarningLimit: 600 },
});
