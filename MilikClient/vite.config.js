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

// package -> chunk; each chunk is cached by browsers until that package changes
const VENDOR_CHUNK = {
  // Core React runtime
  react: "vendor-react", "react-dom": "vendor-react", "react-is": "vendor-react", scheduler: "vendor-react",
  "react-router": "vendor-router", "react-router-dom": "vendor-router",
  "@reduxjs/toolkit": "vendor-redux", "react-redux": "vendor-redux", "redux-persist": "vendor-redux",
  "redux-thunk": "vendor-redux", redux: "vendor-redux", immer: "vendor-redux", reselect: "vendor-redux",
  // Charts and spreadsheet export: large, only used inside the app
  recharts: "vendor-charts",
  xlsx: "vendor-xlsx",
  "socket.io-client": "vendor-socket",
  "use-sync-external-store": "vendor-redux",
  // clsx is shared by react-toastify and recharts; unassigned, it was dragged into vendor-charts
  "react-toastify": "vendor-ui", axios: "vendor-ui", "crypto-js": "vendor-ui", clsx: "vendor-ui",
  "react-icons": "vendor-icons",
};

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
      // live refresh (utils/liveRefresh.js) talks to the API's Socket.IO server
      "/socket.io": { target: "http://localhost:8800", ws: true },
    },
  },

  build: {
    // lists each page's chunks and CSS, so the prerendered website pages can link them up front
    manifest: !isSsrBuild,

    // Raise the warning threshold — our lazy chunks will be small
    chunkSizeWarningLimit: 600,

    rollupOptions: isSsrBuild ? {} : {
      output: {
        // A function, not the { chunk: [packages] } form: that form also pulls each listed package's
        // dependencies (and Rollup's shared helpers) into the named chunk, so the startup code ended
        // up importing vendor-charts (320 KB) for a tiny shared helper and every website visitor
        // downloaded the chart library. Here only the named packages themselves are grouped.
        manualChunks(id) {
          // Rollup's CommonJS helper is shared by several packages; left alone it lands in whichever
          // chunk claims it first (it was vendor-charts). React always loads, so it lives there.
          if (id.includes("commonjsHelpers")) return "vendor-react";
          const m = id.match(/[\\/]node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/);
          if (!m) return undefined;
          return VENDOR_CHUNK[m[1].replace("\\", "/")];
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
