import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import desktopPkg from "../desktop/package.json";

export default defineConfig(({ mode, command }) => ({
  plugins: [react(), tailwindcss()],
  define: {
    'import.meta.env.VITE_FILE_SYNC': JSON.stringify(loadEnv(mode, process.cwd()).VITE_FILE_SYNC ?? String(command === 'serve')),
    __DESKTOP_VERSION__: JSON.stringify(desktopPkg.version),
  },
  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    proxy: {
      "^/api/mcp/?(?:\\?|$)": "http://127.0.0.1:3005",
      "/api": "http://localhost:8000",
      "/uploads": "http://localhost:8000",
      "/collab": { target: "ws://localhost:8001", ws: true },
    },
  },
}));
