import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import tailwindcss from "@tailwindcss/vite";

// One id per build. The app carries it, and version.json publishes the newest one, so a tab left
// open across a deploy can tell it is out of date (hooks/useAppUpdate.js).
const BUILD_ID = new Date().toISOString();
const buildVersionFile = () => ({
  name: "milik-build-version",
  apply: "build",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ build: BUILD_ID }) });
  },
});

// isSsrBuild: the build-time website renderer (src/site/entry-server.jsx, see scripts/prerenderSite.mjs).
// It runs in Node with dependencies left external, so the browser chunk layout below doesn't apply to it.
export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react(), tailwindcss(), ...(isSsrBuild ? [] : [buildVersionFile()])],

  define: {
    "import.meta.env.VITE_APP_BUILD": JSON.stringify(BUILD_ID),
  },

  server: {
    proxy: {
      "/api": "http://localhost:8800",
      "/uploads": "http://localhost:8800",
    },
  },

  build: {
    // lists each page's chunks and CSS, so the prerendered website pages can link them up front
    manifest: !isSsrBuild,

    // Raise the warning threshold — our lazy chunks will be small
    chunkSizeWarningLimit: 600,

    rollupOptions: isSsrBuild ? {} : {
      output: {
        manualChunks: {
          // Core React runtime — cached forever, changes almost never
          "vendor-react": ["react", "react-dom", "react-is"],
          // Routing
          "vendor-router": ["react-router-dom"],
          // State management
          "vendor-redux": [
            "@reduxjs/toolkit",
            "react-redux",
            "redux-persist",
            "redux-thunk",
          ],
          // Charts — large, rarely changes
          "vendor-charts": ["recharts"],
          // Spreadsheet export — very large, only used on export pages
          "vendor-xlsx": ["xlsx"],

          // Real-time comms
          "vendor-socket": ["socket.io-client"],
          // UI utilities
          "vendor-ui": [
            "react-toastify",
            "axios",
            "crypto-js",
          ],
          // Icons — large but treeshaken; grouping reduces per-chunk duplication
          "vendor-icons": ["react-icons"],
        },
      },
    },

    // Use esbuild for minification (faster + smaller output)
    minify: "esbuild",

    // Strip all console.* and debugger statements from production bundle
    esbuildOptions: {
      drop: ["console", "debugger"],
    },

    // Split CSS per chunk so unused styles aren't loaded
    cssCodeSplit: true,

    // Modern browsers only — smaller output, faster parse
    target: "es2018",

    // Source maps off in production = smaller files
    sourcemap: false,
  },

  // Optimise pre-bundling so cold dev starts are faster
  optimizeDeps: {
    include: [
      "react",
      "react-dom",
      "react-router-dom",
      "@reduxjs/toolkit",
      "react-redux",
      "axios",
      "react-toastify",
    ],
  },
}));
