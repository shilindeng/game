import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const rootDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: rootDir,
  publicDir: resolve(rootDir, "public"),
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 5173,
  },
});
