/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

// VITE_BASE: subcaminho de publicação (ex.: "/portal-a3p/" no GitHub Pages). Padrão "/".
export default defineConfig(({ mode }) => ({
  base: loadEnv(mode, ".", "VITE_").VITE_BASE || "/",
  plugins: [react(), tailwindcss()],
  server: { port: 5173 },
  build: { sourcemap: false, target: "es2022" },
  test: { environment: "jsdom", setupFiles: ["./src/test/setup.ts"], css: false },
}));
