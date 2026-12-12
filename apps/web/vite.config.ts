import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import desktopPkg from "../desktop/package.json";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __DESKTOP_VERSION__: JSON.stringify(desktopPkg.version),
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "^/api/mcp/?(?:\\?|$)": "http://127.0.0.1:3005",
      "/api": "http://localhost:8000",
      "/uploads": "http://localhost:8000",
      "/collab": { target: "ws://localhost:8001", ws: true },
    },
  },
});
