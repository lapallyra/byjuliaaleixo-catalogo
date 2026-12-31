import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, "../..");

export default defineConfig(() => {
  const base = process.env.VITE_ADMIN_BASE || "/";
  return {
    base,
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@lapallyra/contracts": resolve(repoRoot, "packages/contracts/src/index.ts"),
        "@lapallyra/brand-tokens": resolve(repoRoot, "packages/brand-tokens/src/index.ts"),
        "@lapallyra/domain-rules": resolve(repoRoot, "packages/domain-rules/src/index.ts"),
        "@lapallyra/api-client": resolve(repoRoot, "packages/api-client/src/index.ts"),
      },
    },
    build: {
      outDir: "dist",
      emptyOutDir: true,
      rollupOptions: {
        output: {
          manualChunks: {
            "vendor-react": ["react", "react-dom", "react-router-dom"],
            "vendor-firebase": ["firebase/app", "firebase/firestore", "firebase/storage", "firebase/auth"],
            "vendor-charts": ["recharts"],
            "vendor-pdf": ["jspdf", "jspdf-autotable", "jszip", "html-to-image"],
            "vendor-utils": ["lucide-react", "date-fns", "clsx", "tailwind-merge", "papaparse"],
          },
        },
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== "true",
    },
  };
});
