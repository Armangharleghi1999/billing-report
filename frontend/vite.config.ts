import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { serviceWorker } from "./pwa/plugin";

export default defineConfig({
  plugins: [react(), serviceWorker()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      "/api": {
        // The server only accepts changes from PUBLIC_URL, so set that to this
        // address too (http://localhost:5173). API_TARGET points dev at a sandbox (scripts/sandbox/run.sh) instead of
        // the live server on :8000.
        target: process.env.API_TARGET ?? "http://localhost:8000",
        changeOrigin: true,
      },
    },
  },
});
