import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  root: "web",
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist", emptyOutDir: true, assetsInlineLimit: 200_000 },
  server: { proxy: { "/api": "http://localhost:8787", "/hooks": "http://localhost:8787", "/slack": "http://localhost:8787" } },
});
