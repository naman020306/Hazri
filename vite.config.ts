import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Optional local backend (server/). Unused while the app runs on mock data.
    proxy: { "/api": "http://localhost:4000" },
  },
});
