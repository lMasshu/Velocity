/// <reference types="vitest" />

import legacy from "@vitejs/plugin-legacy";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    legacy(),
    {
      name: "stride-bundle-budgets",
      writeBundle(_options, bundle) {
        for (const output of Object.values(bundle)) {
          if (output.type !== "chunk") continue;
          const mapboxOnly = Object.keys(output.modules).every(
            (id) =>
              id.includes("/node_modules/mapbox-gl/") || id.startsWith("\0"),
          );
          // Ionic reste en un seul chunk : découpé (maxSize), ses classes s'évaluaient
          // avant leur classe parente et l'appli buildée restait blanche.
          const limit =
            output.name.startsWith("mapbox") && mapboxOnly
              ? 2_100_000
              : output.name.startsWith("ionic")
                ? 1_400_000
                : 500_000;
          if (Buffer.byteLength(output.code, "utf8") > limit) {
            this.error(
              `Bundle ${output.fileName} dépasse son budget de ${limit} octets`,
            );
          }
        }
      },
    },
  ],
  build: {
    // The plugin above enforces 500 kB for every chunk except isolated Mapbox and Ionic.
    chunkSizeWarningLimit: 2100,
    rolldownOptions: {
      // Legacy transpilation normally dominates build time.
      checks: { bundlerTimings: false },
      output: {
        codeSplitting: {
          groups: [
            { name: "mapbox", test: /node_modules\/mapbox-gl/, priority: 100 },
            { name: "ionic", test: /node_modules\/@ionic/ },
            { name: "react-dom", test: /node_modules\/react-dom/ },
            { name: "ionicons", test: /node_modules\/ionicons/ },
            // Auth0 (SDK SPA inclus) pèse plus de la moitié du chunk principal legacy.
            { name: "auth0", test: /node_modules\/@auth0/ },
          ],
        },
      },
    },
  },
  envPrefix: ["VITE_", "MAPBOX_"],
  server: {
    host: "127.0.0.1",
    port: 5173,
    allowedHosts: ["localhost", "127.0.0.1"],
    proxy: {
      "/api": {
        target: "http://localhost:3000",
        changeOrigin: true,
      },
    },
  },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: "./src/setupTests.ts",
    passWithNoTests: true,
  },
});
