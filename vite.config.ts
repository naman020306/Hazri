import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        // Long-lived, separately cached chunks for the big libraries.
        advancedChunks: {
          groups: [
            { name: "react", test: /node_modules[\/](react|react-dom|react-router|scheduler)[\/]/ },
            { name: "charts", test: /node_modules[\/](recharts|d3-|victory-vendor)/ },
            { name: "motion", test: /node_modules[\/](motion|framer-motion|motion-dom|motion-utils)[\/]/ },
            // One small file for all icons instead of ~40 tiny requests.
            { name: "icons", test: /node_modules[\/]lucide-react[\/]/ },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    // Optional local backend (server/). Unused while the app runs on mock data.
    proxy: { "/api": "http://localhost:4000" },
  },
});
